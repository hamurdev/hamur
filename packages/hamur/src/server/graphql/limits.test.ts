import { describe, expect, test } from "bun:test"
import { aliasCount, checkCost, checkStaticLimits, operationCost, operationDepth } from "./limits.ts"
import { parse } from "./parser.ts"
import { buildSchema } from "./schema.ts"
import type { OperationDefinitionNode } from "./ast.ts"

const built = buildSchema([
  {
    file: "schema.graphql",
    document: parse(`
      type Query {
        posts(first: Int, last: Int, limit: Int): [Post!]!
        post: Post
        search(term: String): [Post!]!
      }
      type Post {
        title: String!
        author: User!
        comments(first: Int): [Comment!]!
      }
      type User { name: String! }
      type Comment { text: String author: User }
    `),
  },
])
const schema = built.schema!

function operationOf(source: string) {
  const document = parse(source)
  return {
    document,
    operation: document.definitions.find((d) => d.kind === "OperationDefinition") as OperationDefinitionNode,
  }
}

function cost(
  source: string,
  options: { listSize?: number; cost?: Record<string, number>; variables?: Record<string, unknown> } = {},
) {
  const { document, operation } = operationOf(source)
  return operationCost(schema, document, operation, { listSize: 10, ...options })
}

describe("depth", () => {
  test("a root field is depth 1 and fragments are expanded", () => {
    const { document, operation } = operationOf(`
      { post { ...F } }
      fragment F on Post { author { name } }
    `)
    expect(operationDepth(document, operation)).toBe(3)
  })

  test("fields inside __schema and __type are not counted", () => {
    const { document, operation } = operationOf(
      `{ __schema { types { fields { type { ofType { name } } } } } __type(name: "Post") { name } post { title } }`,
    )
    expect(operationDepth(document, operation)).toBe(2)
  })

  test("a depth over the limit is one error with DEPTH_LIMIT, false turns the check off", () => {
    const { document, operation } = operationOf("{ post { author { name } } }")
    const errors = checkStaticLimits(document, operation, { depth: 2, aliases: false })
    expect(errors[0]?.rule).toBe("Operation limits")
    expect(errors.map((error) => [error.extensions.code, error.message])).toEqual([
      ["DEPTH_LIMIT", "Operation depth of 3 exceeds the limit of 2."],
    ])
    expect(checkStaticLimits(document, operation, { depth: 3, aliases: false })).toEqual([])
    expect(checkStaticLimits(document, operation, { depth: false, aliases: false })).toEqual([])
  })
})

describe("aliases", () => {
  test("aliased fields are counted with fragments expanded, including introspection", () => {
    const { document, operation } = operationOf(`
      { a: post { ...F } b: post { ...F } i: __schema { queryType { name } } }
      fragment F on Post { t: title u: title }
    `)
    expect(aliasCount(document, operation)).toBe(7)
  })

  test("an alias count over the limit is one error with ALIAS_LIMIT", () => {
    const { document, operation } = operationOf("{ a: post { title } b: post { title } }")
    const errors = checkStaticLimits(document, operation, { depth: false, aliases: 1 })
    expect(errors.map((error) => error.extensions.code)).toEqual(["ALIAS_LIMIT"])
  })

  test("depth and aliases failing together are two errors, one each", () => {
    const { document, operation } = operationOf("{ a: post { author { name } } }")
    const errors = checkStaticLimits(document, operation, { depth: 1, aliases: 0 })
    expect(errors.map((error) => error.extensions.code)).toEqual(["DEPTH_LIMIT", "ALIAS_LIMIT"])
  })
})

describe("cost", () => {
  test("posts(first: 20) { title author { name } } costs 1 + 20 × 1 = 21", () => {
    expect(cost("{ posts(first: 20) { title author { name } } }")).toBe(21)
  })

  test("a list without first, last or limit multiplies by listSize", () => {
    expect(cost("{ posts { author { name } } }")).toBe(11)
    expect(cost("{ posts { author { name } } }", { listSize: 3 })).toBe(4)
  })

  test("last and limit work like first, and the first one present wins", () => {
    expect(cost("{ posts(last: 5) { author { name } } }")).toBe(6)
    expect(cost("{ posts(limit: 7) { author { name } } }")).toBe(8)
    expect(cost("{ posts(limit: 7, first: 2) { author { name } } }")).toBe(3)
  })

  test("a variable is read after coercion and only an Int counts", () => {
    expect(cost("query($n: Int) { posts(first: $n) { author { name } } }", { variables: { n: 4 } })).toBe(5)
    expect(cost("query($n: Int) { posts(first: $n) { author { name } } }", { variables: { n: null } })).toBe(11)
    expect(cost("query($n: Int) { posts(first: $n) { author { name } } }", { variables: { n: 1.5 } })).toBe(11)
  })

  test("nested lists multiply", () => {
    expect(cost("{ posts(first: 2) { comments(first: 3) { author { name } } } }")).toBe(9)
  })

  test("scalar fields cost 0 and a single object costs 1", () => {
    expect(cost("{ post { title } }")).toBe(1)
  })

  test("cost overrides by schema coordinate, then by return type", () => {
    expect(cost('{ search(term: "a") { author { name } } }', { cost: { "Query.search": 50 } })).toBe(60)
    expect(cost("{ posts(first: 20) { author { name } } }", { cost: { User: 3 } })).toBe(61)
    expect(cost("{ posts(first: 20) { author { name } } }", { cost: { User: 3, "Post.author": 2 } })).toBe(41)
  })

  test("fragments are expanded and the branches of an abstract type are summed", () => {
    expect(
      cost(`
        { posts(first: 2) { ...A ... on Post { author { name } } } }
        fragment A on Post { author { name } }
      `),
    ).toBe(5)
  })

  test("introspection fields cost 0", () => {
    expect(
      cost('{ __schema { types { name fields { name } } } __type(name: "Post") { name } post { __typename title } }'),
    ).toBe(1)
  })

  test("a cost over the limit is one error with COST_LIMIT, false turns the check off", () => {
    const { document, operation } = operationOf("{ posts(first: 20) { author { name } } }")
    const error = checkCost(schema, document, operation, { cost: 20, listSize: 10 })
    expect(error?.extensions.code).toBe("COST_LIMIT")
    expect(error?.message).toBe("Operation cost of 21 exceeds the limit of 20.")
    expect(checkCost(schema, document, operation, { cost: 21, listSize: 10 })).toBeUndefined()
    expect(checkCost(schema, document, operation, { cost: false, listSize: 10 })).toBeUndefined()
  })

  test("a document of fragments that spread each other many times is computed once per fragment", () => {
    const fragments = Array.from(
      { length: 40 },
      (_, i) => `fragment F${i} on Post { author { name } ...F${i + 1} ...F${i + 1} }`,
    )
    const source = `{ post { ...F0 } } ${fragments.join("\n")} fragment F40 on Post { title }`
    const { document, operation } = operationOf(source)
    expect(operationCost(schema, document, operation, { listSize: 10 })).toBe(2 ** 40)
    expect(operationDepth(document, operation)).toBe(3)
    expect(aliasCount(document, operation)).toBe(0)
  })
})

test("operations share one visit to a fragment and count each spread", () => {
  const document = parse(`
    query A { post { ...F } }
    query B { post { ...F ...F } }
    fragment F on Post { a: author { name } }
  `)
  const fragment = document.definitions[2]!
  if (fragment.kind !== "FragmentDefinition") throw new Error("Expected a fragment")
  const selections = fragment.selectionSet.selections
  let visits = 0
  Object.defineProperty(fragment.selectionSet, "selections", {
    get() {
      visits++
      return selections
    },
  })
  const operations = document.definitions.filter((node) => node.kind === "OperationDefinition")
  const errors = operations.map((operation) => checkStaticLimits(document, operation, { depth: 2, aliases: 1 }))
  expect(errors.map((list) => list.map((error) => error.extensions.code))).toEqual([
    ["DEPTH_LIMIT"],
    ["DEPTH_LIMIT", "ALIAS_LIMIT"],
  ])
  expect(visits).toBe(1)
})

describe("introspection list depth", () => {
  const limits = { depth: false, aliases: false } as const
  test("type wrappers and sibling lists leave the depth unchanged", () => {
    const { document, operation } = operationOf(`{ __schema {
      types { fields { args { type { ofType { ofType { name } } } } } interfaces { name } }
      directives { args { type { inputFields { name } } } }
    } }`)
    expect(checkStaticLimits(document, operation, limits)).toEqual([])
  })

  for (const selection of [
    "__schema { types { interfaces { possibleTypes { fields { name } } } } }",
    "__schema { directives { args { type { inputFields { type { enumValues { name } } } } } } }",
    '__type(name:"Post") { fields { args { type { ofType { interfaces { fields { name } } } } } } }',
  ]) {
    test(selection, () => {
      const { document, operation } = operationOf(`{ ${selection} }`)
      expect(checkStaticLimits(document, operation, limits).map((error) => error.extensions.code)).toEqual([
        "DEPTH_LIMIT",
      ])
    })
  }
})

describe("interface field costs", () => {
  const local = buildSchema([
    {
      file: "schema.graphql",
      document: parse(`
    type Query { post: Post item: Item result: Result }
    interface Item { comments(first: Int): [Comment!]! }
    type Post implements Item { comments(first: Int): [Comment!]! }
    type Video implements Item { comments(first: Int): [Comment!]! }
    union Result = Post | Video
    type Comment { id: ID! }
  `),
    },
  ]).schema!
  function price(source: string, cost: Record<string, number>) {
    const { document, operation } = operationOf(source)
    return operationCost(local, document, operation, { listSize: 10, cost })
  }

  test("a concrete branch uses its own coordinate and branches add together", () => {
    const cost = { "Post.comments": 100, "Video.comments": 2 }
    expect(price("{ post { comments { id } } }", cost)).toBe(101)
    expect(price("{ result { ... on Post { comments { id } } ... on Video { comments { id } } } }", cost)).toBe(103)
    expect(price("{ item { comments { id } } }", { ...cost, "Item.comments": 120 })).toBe(121)
  })

  test("the highest implementation cost applies through interfaces and fragments", () => {
    const cost = { "Post.comments": 100, "Video.comments": 2, "Item.comments": 5 }
    for (const source of [
      "{ post { ... on Item { comments { id } } } }",
      "{ item { comments { id } } }",
      "{ result { ... on Item { comments { id } } } }",
      "{ item { ...F } } fragment F on Item { comments { id } }",
    ]) {
      expect(price(source, cost)).toBe(101)
    }
  })

  test("the resolver price and the list multiplier each apply once", () => {
    const { document, operation } = operationOf("{ item { comments(first: 3) { id } } }")
    const cost = { "Post.comments": 100, "Comment.id": 4 }
    const limits = { cost: 112, listSize: 10 }
    expect(checkCost(local, document, operation, limits, { cost })?.message).toBe(
      "Operation cost of 113 exceeds the limit of 112.",
    )
  })
})

test("only a supplied list size changes the list factor", () => {
  const variables = Object.create({ length: 0 })
  expect(cost("query($length: Int) { posts(first: $length) { author { name } } }", { variables })).toBe(11)
})

describe("the highest price of an interface field", () => {
  function counted(...objects: string[]) {
    const types = objects.map((name) => `type ${name} implements Item { id: ID }`).join("\n")
    const sdl = `type Query { item: Item } interface Item { id: ID } ${types}`
    const loaded = buildSchema([{ file: "schema.graphql", document: parse(sdl) }]).schema!
    let walks = 0
    const schema = {
      ...loaded,
      possibleTypes: (type: Parameters<typeof loaded.possibleTypes>[0]) => (walks++, loaded.possibleTypes(type)),
    }
    const price = (cost: Record<string, number>) => {
      const { document, operation } = operationOf("{ item { id } }")
      return operationCost(schema, document, operation, { listSize: 10, cost })
    }
    return { price, walks: () => walks }
  }

  test("is found once for a schema and a cost table", () => {
    const { price, walks } = counted("A", "B")
    const cost = { "B.id": 5 }
    expect([price(cost), price(cost), price(cost)]).toEqual([6, 6, 6])
    expect(walks()).toBe(1)
  })

  test("another cost table or a reloaded schema is priced anew", () => {
    const cost = { "B.id": 5, "C.id": 9 }
    const first = counted("A", "B")
    expect(first.price(cost)).toBe(6)
    expect(first.price({ "B.id": 7 })).toBe(8)
    expect(counted("A", "B", "C").price(cost)).toBe(10)
    expect(first.price(cost)).toBe(6)
  })
})
