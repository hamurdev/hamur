import { expect, test } from "bun:test"
import { parse } from "../parser.ts"
import { buildSchema } from "../schema.ts"
import { createValidationContext } from "../validation-context.ts"
import { check } from "./field-selection-merging.ts"

const schema = buildSchema([
  {
    file: "schema.graphql",
    document: parse(`
    interface Pet { owner: User }
    type Dog implements Pet { owner: User }
    type Cat implements Pet { owner: User }
    type User { name: String nickname: String age: Int }
    type Query { pet: Pet user(a: Int, b: Int): User }
  `),
  },
]).schema!

function messages(source: string) {
  const context = createValidationContext(schema, parse(source))
  check(context)
  return context.errors.map((error) => error.message)
}

test("arguments merge in either order and child fields respect exclusive parents", () => {
  expect(messages("{ user(a: 1 b: 2) { name } user(b: 2 a: 1) { nickname } }")).toEqual([])
  const source = `{ pet { ... on Dog { owner { value: name } } ... on Cat { owner { value: nickname } } } }`
  expect(messages(source)).toEqual([])
  expect(messages(source.replace("nickname", "age"))).toEqual([
    'Fields "owner" conflict because subfields "value" conflict because they return conflicting types "String" and "Int". Use different aliases on the fields to fetch both if this was intentional.',
  ])
  expect(messages(source.replace("on Cat", "on Pet"))).toEqual([
    'Fields "owner" conflict because subfields "value" conflict because "name" and "nickname" are different fields. Use different aliases on the fields to fetch both if this was intentional.',
  ])
})

test("fields selected together still merge after being selected on separate objects", () => {
  expect(
    messages(`{
    pet { ... on Dog { owner { ...A } } ... on Cat { owner { ...B } } }
    user { ...A ...B }
  }
  fragment A on User { value: name }
  fragment B on User { value: nickname }`),
  ).toEqual([
    'Fields "value" conflict because "name" and "nickname" are different fields. Use different aliases on the fields to fetch both if this was intentional.',
  ])
})

function work(n: number, k: number, m: number) {
  const fields = "name ".repeat(n)
  const fragments = Array.from(
    { length: m },
    (_, i) => `fragment F${i} on User { name ...F${i + 1} ...F${i + 1} }`,
  ).join(" ")
  const source = `{ user { ${"... { ".repeat(k)} ...F0 ${"}".repeat(k)} } }
    ${fragments} fragment F${m} on User { ${fields} }`
  const context = createValidationContext(schema, parse(source))
  let reads = 0
  for (const scope of context.scopes) {
    for (const { node } of scope.fields) {
      for (const key of ["arguments", "name"] as const) {
        const value = node[key]
        Object.defineProperty(node, key, {
          get() {
            reads++
            return value
          },
        })
      }
    }
  }
  const fragment = context.fragment
  context.fragment = (name) => {
    reads++
    return fragment(name)
  }
  check(context)
  expect(context.errors).toEqual([])
  return reads
}

test("doubling a repeated field keeps work linear", () => {
  expect(work(64, 0, 0)).toBeLessThanOrEqual(2.1 * work(32, 0, 0))
})

test("inline fragments leave the work on the inner fields unchanged", () => {
  expect(work(32, 32, 0)).toBe(work(32, 16, 0))
})

test("a chain of repeated spreads visits each fragment once per merge", () => {
  expect(work(1, 0, 64)).toBeLessThanOrEqual(2 * work(1, 0, 32))
})

test("many response names share a check of the same fragments", () => {
  const aliases = Array.from({ length: 32 }, (_, i) => `u${i}: user { ...A ...B }`)
  const context = createValidationContext(
    schema,
    parse(`{ ${aliases.join(" ")} }
    fragment A on User { name ...C }
    fragment B on User { nickname ...C }
    fragment C on User { age }`),
  )
  const fragment = context.fragment
  let visits = 0
  context.fragment = (name) => {
    if (name === "C") visits++
    return fragment(name)
  }
  check(context)
  expect(context.errors).toEqual([])
  expect(visits).toBeLessThanOrEqual(2)
})

const recursive = buildSchema([
  {
    file: "schema.graphql",
    document: parse(`
  interface N { n: N x: String y: String }
  type A implements N { n: N x: String y: String }
  type B implements N { n: N x: String y: String }
  type Query { n: N }
`),
  },
]).schema!

test("an abstract selection overlaps each concrete branch separately", () => {
  for (const [shared, errors] of [
    ["x", 0],
    ["v: x", 1],
  ] as const) {
    const context = createValidationContext(
      recursive,
      parse(`{ n {
      ... on A { n { v: x } }
      ... on B { n { v: y } }
      n { ${shared} }
    } }`),
    )
    check(context)
    expect(context.errors).toHaveLength(errors)
  }
})

test("concrete and abstract paths compare at most quadratically in the field count", () => {
  for (const depth of [4, 6, 8, 10]) {
    let source = "x"
    for (let i = 0; i < depth; i++) {
      const branch = (type: string) => `... on ${type} { n { ${"n { ".repeat(i)} ${type}${i}: x ${"}".repeat(i)} } }`
      source = `${branch("A")} ${branch("B")} n { ${source} }`
    }
    const context = createValidationContext(recursive, parse(`{ n { ${source} } }`))
    const fields = context.scopes[0]!.fields
    let visits = 0
    for (const { node } of fields) {
      const name = node.name
      Object.defineProperty(node, "name", {
        get() {
          visits++
          return name
        },
      })
    }
    check(context)
    expect(context.errors).toEqual([])
    expect(visits).toBeLessThanOrEqual(fields.length ** 2)
  }
})

test("field comparisons stop at the document limit", () => {
  const spreads = Array.from({ length: 400 }, (_, i) => `...F${i}`).join(" ")
  const fragments = Array.from({ length: 400 }, (_, i) => `fragment F${i} on User { name }`).join(" ")
  const context = createValidationContext(
    schema,
    parse(`{ user { ${spreads} } other: user { ${spreads} } } ${fragments}`, { maxTokens: 5000 }),
  )
  check(context)
  expect(context.errors.map((error) => [error.extensions.code, error.message])).toEqual([
    ["FIELD_MERGE_LIMIT", "Field selection merging exceeds the limit of 100000 comparisons."],
  ])
})
