import { describe, expect, test } from "bun:test"
import { suggestionList } from "./validation-context.ts"
import { parse } from "./parser.ts"
import { buildSchema } from "./schema.ts"
import { rules, runRules, validate } from "./validate.ts"

const schema = buildSchema([
  {
    file: "schema.graphql",
    document: parse(`
      type Query { post(id: ID!): Post posts: [Post!]! }
      type Post { title: String! author: User! }
      type User { name: String! }
      enum Sort { NEW OLD }
    `),
  },
]).schema!

describe("validate", () => {
  test("every rule runs and a valid document has no errors", () => {
    expect(rules).toHaveLength(30)
    expect(validate(schema, parse('{ post(id: "1") { title author { name } } }'))).toEqual([])
  })

  test("stops after 100 errors and says so", () => {
    const source = `{ ${Array.from({ length: 150 }, (_, i) => `f${i}`).join(" ")} }`
    const errors = validate(schema, parse(source))
    expect(errors).toHaveLength(101)
    expect(errors[99]!.message).toBe('Cannot query field "f99" on type "Query".')
    expect(errors[100]!.message).toBe("Too many validation errors, error limit reached. Validation aborted.")
  })

  test("a validation error carries its rule, locations and code", () => {
    const [error] = validate(schema, parse("{ nope }"))
    expect(error).toMatchObject({
      rule: "5.3.1",
      locations: [{ line: 1, column: 3 }],
      extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
    })
  })

  describe("suggestions", () => {
    const names = [
      ["a field", "{ posts { titel } }", 'Cannot query field "titel" on type "Post".', ' Did you mean "title"?'],
      [
        "an argument",
        '{ post(idd: "1") { title } }',
        'Unknown argument "idd" on field "Query.post".',
        ' Did you mean "id"?',
      ],
      ["a type", "fragment F on Pos { title }", 'Unknown type "Pos".', ' Did you mean "Post"?'],
    ] as const

    test("on adds Did you mean to fields, arguments and types", () => {
      for (const [, source, message, suggestion] of names) {
        const errors = validate(schema, parse(source), { suggestions: true })
        expect(errors.map((error) => error.message)).toContain(message + suggestion)
      }
    })

    test("off never names a schema member the client did not write", () => {
      for (const [, source, message] of names) {
        const errors = validate(schema, parse(source))
        expect(errors.map((error) => error.message)).toContain(message)
        for (const error of errors) expect(error.message).not.toContain("Did you mean")
      }
    })

    test("an enum value is suggested only when on", () => {
      const enumSchema = buildSchema([
        { file: "a.graphql", document: parse("type Query { sorted(by: Sort): Int } enum Sort { NEW OLD }") },
      ]).schema!
      const source = "{ sorted(by: OLDD) }"
      expect(validate(enumSchema, parse(source), { suggestions: true })[0]!.message).toBe(
        'Value "OLDD" does not exist in "Sort" enum. Did you mean "OLD"?',
      )
      expect(validate(enumSchema, parse(source))[0]!.message).toBe('Value "OLDD" does not exist in "Sort" enum.')
    })
  })

  describe("introspection", () => {
    test("off gives INTROSPECTION_DISABLED for __schema and __type, and __typename works", () => {
      const errors = validate(
        schema,
        parse('{ __schema { types { name } } __type(name: "Post") { name } post(id: "1") { __typename } }'),
      )
      expect(errors.map((error) => [error.extensions.code, error.locations[0]])).toEqual([
        ["INTROSPECTION_DISABLED", { line: 1, column: 3 }],
        ["INTROSPECTION_DISABLED", { line: 1, column: 31 }],
      ])
    })

    test("on lets __schema and __type through", () => {
      const source = '{ __schema { types { name } } __type(name: "Post") { name } }'
      expect(validate(schema, parse(source), { introspection: true })).toEqual([])
    })

    test("__schema below the query root is an ordinary unknown field", () => {
      const errors = validate(schema, parse('{ post(id: "1") { __schema { types { name } } } }'), {
        introspection: true,
      })
      expect(errors.map((error) => error.extensions.code)).toEqual(["GRAPHQL_VALIDATION_FAILED"])
    })
  })
})

test("non-repeatable directives are reported in first-use order at each location", () => {
  const errors = validate(
    schema,
    parse(
      `{ posts { title @skip(if:true) @include(if:true) @include(if:false) @skip(if:false) @skip(if:true) title @skip(if:true) } }`,
    ),
  )
  expect(errors.map((error) => [error.message, error.locations.length])).toEqual([
    ['The directive "@skip" can only be used once at this location.', 3],
    ['The directive "@include" can only be used once at this location.', 2],
  ])
})

test("directive name visits grow with the number of directives", () => {
  function visits(n: number) {
    const document = parse(`{ posts ${"@skip(if:true) ".repeat(n)} { title } }`)
    const operation = document.definitions[0]!
    if (operation.kind !== "OperationDefinition") throw new Error("Expected an operation")
    let count = 0
    for (const directive of operation.selectionSet.selections[0]!.directives) {
      const name = directive.name
      Object.defineProperty(directive, "name", {
        get() {
          count++
          return name
        },
      })
    }
    expect(validate(schema, document)[0]?.locations).toHaveLength(4)
    return count
  }
  expect(visits(64)).toBeLessThanOrEqual(2 * visits(32))
})

test("required arguments and input fields use the first value for each name", () => {
  const local = buildSchema([
    { file: "schema.graphql", document: parse("input I { x: Int! } type Query { f(x: Int! i: I): Int }") },
  ]).schema!
  const errors = validate(local, parse("{ f(x: null x: 1 i: {x: 1 x: null}) }"))
  expect(errors.map((error) => error.rule)).toEqual(["5.4.2", "5.4.3", "5.6.3"])
})

test("required arguments and input fields each take one pass over the supplied names", () => {
  const names = Array.from({ length: 48 }, (_, i) => `x${i}`)
  const definitions = names.map((name) => name + ": Int!").join(" ")
  const values = names.map((name) => name + ": 1").join(" ")
  const local = buildSchema([
    {
      file: "schema.graphql",
      document: parse(`input I { ${definitions} } type Query { f(i: I ${definitions}): Int }`),
    },
  ]).schema!
  const document = parse(`{ f(i: { ${values} } ${values}) }`)
  const operation = document.definitions[0]!
  if (operation.kind !== "OperationDefinition") throw new Error("Expected an operation")
  const field = operation.selectionSet.selections[0]!
  if (field.kind !== "Field") throw new Error("Expected a field")
  const input = field.arguments[0]!.value
  if (input.kind !== "ObjectValue") throw new Error("Expected an input")
  let visits = 0
  for (const node of [...field.arguments, ...input.fields]) {
    const name = node.name
    Object.defineProperty(node, "name", {
      get() {
        visits++
        return name
      },
    })
  }
  const required = rules.filter((rule) => rule.section === "5.4.3" || rule.section === "5.6.4")
  expect(runRules(required, local, document)).toEqual([])
  expect(visits).toBeLessThan(6 * names.length)
})

test("each operation checks its own variable definitions against shared fragments", () => {
  const document = parse(`
    query A($id: ID!) { ...F }
    query B($id: String!) { ...F }
    query C { ...F }
    fragment F on Query { post(id: $id) { title } }
  `)
  expect(validate(schema, document).map((error) => error.message)).toEqual([
    'Variable "$id" is not defined by operation "C".',
    'Variable "$id" of type "String!" used in position expecting type "ID!".',
  ])
})

test("variable rules read a shared fragment value once and resolve each declaration once", () => {
  const document = parse(`
    query A($id: ID!) { ...F ...F }
    query B($id: ID!) { ...F }
    fragment F on Query { ${"post(id: $id) { title } ".repeat(32)} }
  `)
  let reads = 0
  for (const definition of document.definitions) {
    if (definition.kind === "OperationDefinition") {
      const variable = definition.variableDefinitions[0]!
      const type = variable.type
      Object.defineProperty(variable, "type", {
        get() {
          reads++
          return type
        },
      })
    } else if (definition.kind === "FragmentDefinition") {
      for (const field of definition.selectionSet.selections) {
        if (field.kind !== "Field") continue
        const argument = field.arguments[0]!
        const value = argument.value
        const kind = value.kind
        Object.defineProperty(value, "kind", {
          get() {
            reads++
            return kind
          },
        })
      }
    }
  }
  expect(
    runRules(
      rules.filter((rule) => rule.section.startsWith("5.8.")),
      schema,
      document,
    ),
  ).toEqual([])
  expect(reads).toBeLessThanOrEqual(40)
})

test("validation messages keep up to 1024 characters including the ellipsis", () => {
  const text = (name: string) => `Cannot query field "${name}" on type "Query".`
  for (const length of [1024, 1025]) {
    const name = "a".repeat(length - text("").length)
    const [error] = validate(schema, parse(`{ ${name} }`))
    expect(error!.message).toBe(length === 1024 ? text(name) : text(name).slice(0, 1023) + "…")
    expect(error!.locations).toEqual([{ line: 1, column: 3 }])
  }
})

test("suggestions score only names within the length threshold", () => {
  let scored = 0
  const candidate = (text: string) =>
    Object.assign(new String(text), {
      toLowerCase() {
        scored++
        return text
      },
    }) as unknown as string
  const near = candidate("abcdefgh")
  expect(suggestionList("abcde", [candidate("a"), near, candidate("abcdefghi")])).toEqual([near])
  expect(scored).toBe(1)
})

test("nested object fields merge in either order and list order matters", () => {
  const local = buildSchema([
    {
      file: "s.graphql",
      document: parse(
        "input Pair { x: Int y: Int } input Options { pairs: [Pair] flag: Boolean } type Query { f(o:Options): Int }",
      ),
    },
  ]).schema!
  const check = (pairs: string) =>
    validate(local, parse(`{ f(o:{flag:true pairs:[{x:1 y:2},{x:3}]}) f(o:{pairs:[${pairs}] flag:true}) }`))
  expect(check("{x:3},{y:2 x:1}")[0]?.message).toContain("differing arguments")
  expect(check("{y:2 x:4},{x:3}")[0]?.message).toContain("differing arguments")
  expect(check("{y:2 x:1},{x:3}")).toEqual([])
})

test("a fragment cycle reports its first four spreads and names the whole cycle", () => {
  const document = parse(`{ ...A }
fragment A on Query { ...B }
fragment B on Query { ...C }
fragment C on Query { ...D }
fragment D on Query { ...E }
fragment E on Query { ...A }`)
  const [error] = validate(schema, document)
  expect(error?.message).toBe('Cannot spread fragment "A" within itself via "B", "C", "D", "E".')
  expect(error?.locations).toEqual([2, 3, 4, 5].map((line) => ({ line, column: 23 })))
})
