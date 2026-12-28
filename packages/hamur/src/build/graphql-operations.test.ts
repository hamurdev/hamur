import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { resolveGraphQL, type ResolvedGraphQLConfig } from "../config/graphql.ts"
import { createEvent } from "../server/event.ts"
import { createGraphQL } from "../server/graphql/http.ts"
import { parse } from "../server/graphql/parser.ts"
import { buildSchema } from "../server/graphql/schema.ts"
import { validate } from "../server/graphql/validate.ts"
import { buildOperations } from "./graphql-operations.ts"

const fields = Array.from({ length: 10 }, (_, i) => "f" + i)
const schema = buildSchema([
  {
    file: "schema.graphql",
    document: parse(`type Query { viewer: User } type User { ${fields.map((name) => name + ": Int").join(" ")} }`),
  },
]).compact!
const names = Array.from({ length: 100 }, (_, i) => "F" + i)
const selection = `{ viewer { ${names.map((name) => "..." + name).join(" ")} } }`
const sources = [
  `query A ${selection}`,
  `query B ${selection}`,
  names.map((name) => `fragment ${name} on User { ${fields.join(" ")} }`).join("\n"),
]
const config = resolveGraphQL({}, { dev: false, maxBodySize: 1048576 }) as ResolvedGraphQLConfig

test("the comparison limit applies to a request with two operations sharing fragments", async () => {
  const server = createGraphQL({
    schema,
    config,
    parse,
    validate,
    dev: false,
    resolvers: {
      resolvers: [{ file: "q.resolver.ts", load: async () => ({ default: { Query: { viewer: () => null } } }) }],
    },
  })
  const request = new Request("http://localhost/api/graphql", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: sources.join("\n"), operationName: "A" }),
  })
  const response = await server.serve(createEvent(request, {}))
  expect(await response.json()).toMatchObject({ errors: [{ extensions: { code: "FIELD_MERGE_LIMIT" } }] })
})

test("the build validates both operations with all their shared fragments", async () => {
  const root = await mkdtemp(join(tmpdir(), "operations-"))
  try {
    const files = sources.map((_, i) => join(root, i + ".graphql"))
    for (const [i, source] of sources.entries()) await Bun.write(files[i]!, source)
    const result = await buildOperations(schema, files, config, root)
    expect(result.errors).toEqual([])
    expect(result.operations.map((op) => op.name)).toEqual(["A", "B"])
  } finally {
    await rm(root, { recursive: true })
  }
})

test("the build uses a default variable named __proto__ for the list size", async () => {
  const root = await mkdtemp(join(tmpdir(), "operations-"))
  try {
    const file = join(root, "query.graphql")
    await Bun.write(file, "query Q($__proto__:Int=1){ users(first:$__proto__){ friend { name } } }")
    const compact = buildSchema([
      {
        file: "s.graphql",
        document: parse("type Query { users(first:Int): [User] } type User { friend:User name:String }"),
      },
    ]).compact!
    const result = await buildOperations(
      compact,
      [file],
      { ...config, limits: { ...config.limits, cost: 2, listSize: 10 } },
      root,
    )
    expect(result.errors).toEqual([])
  } finally {
    await rm(root, { recursive: true })
  }
})
