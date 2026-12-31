import { mediaMatch, parseAcceptHeader, type AcceptEntry } from "../../shared/accept.ts"
import { createError, isHamurError } from "../../app/error.ts"
import type { ResolvedGraphQLConfig } from "../../config/graphql.ts"
import { readBodyBytes } from "../body.ts"
import { reportError, useLogger, type HamurEvent } from "../event.ts"
import { errorJson, toResponse } from "../handler.ts"
import { once } from "../in-flight.ts"
import type { DocumentNode, OperationDefinitionNode } from "./ast.ts"
import { createLRU } from "./cache.ts"
import { execute, createPlanStore, inputTypesFor, type Admitted, type PlanStore } from "./execute.ts"
import { formatError, MASKED_MESSAGE, type ErrorLike } from "./errors.ts"
import { checkCost, checkStaticLimits } from "./limits.ts"
import type { GraphQLSyntaxError } from "./lexer.ts"
import type { parse } from "./parser.ts"
import { loadSchema, type CompactSchema, type GraphQLSchema } from "./schema.ts"
import { loadResolvers, type GraphQLResolverModules } from "./resolvers.ts"
import type { validate } from "./validate.ts"
import { coerceVariableValues } from "./values.ts"

/** A trusted document of `#hamur/graphql-documents`: parsed, validated and measured at build. */
export interface CompactDocument {
  /** One operation and the fragments it spreads, sorted by name. */
  document: DocumentNode
  depth: number
  aliases: number
}

export interface CreateGraphQLOptions {
  config: ResolvedGraphQLConfig
  schema: CompactSchema
  resolvers: GraphQLResolverModules
  documents?: Record<string, CompactDocument>
  parse?: typeof parse
  validate?: typeof validate
  /** The module `introspection.ts`; absent when introspection is off, in which case `__schema` and `__type` are refused. */
  introspection?: typeof import("./introspection.ts")
  /** The module `subscribe.ts`; passed only when the schema has a subscription root. */
  subscriptions?: typeof import("./subscribe.ts")
  /** Receives every error that is neither a `GraphQLError` nor a `HamurError`: the server `error` hook. */
  onError?: (error: unknown, event: HamurEvent) => void | Promise<void>
  dev: boolean
}

export interface GraphQLServer {
  path: string
  serve(event: HamurEvent): Promise<Response>
}

interface Media {
  type: string
  modern: boolean
}

interface Params {
  query?: string
  documentId?: string
  operationName?: string
  variables?: Record<string, unknown>
}

interface Entry {
  document: DocumentNode
  errors: ErrorLike[]
  plans: PlanStore
  measurement: { kind: "built" } | { kind: "parsed"; limits: Map<OperationDefinitionNode, ErrorLike[]> }
  /** The cost check of an operation without variables, whose cost cannot change between requests. */
  costs: Map<OperationDefinitionNode, ErrorLike | null>
}

type CompileQuery = (rt: Runtime, query: string) => Entry | ErrorLike

type Runtime = Pick<Admitted, "schema" | "resolvers">

class ParameterError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const MODERN: Media = { type: "application/graphql-response+json; charset=utf-8", modern: true }
const LEGACY: Media = { type: "application/json; charset=utf-8", modern: false }
/** A request that accepts `text/event-stream` and neither JSON type: answered like MODERN until the operation is known. */
const STREAM: Media = { type: MODERN.type, modern: true }
const NOT_ACCEPTABLE = "Use accept: application/graphql-response+json or application/json"
/** The heap the parsed documents may take together, whatever `cache.documents` allows. */
const MAX_CACHE_BYTES = 48 * 1024 * 1024
/** Measured on Bun and Node. Every token is weighed as a field name, which takes the most heap of all tokens. */
const ENTRY_BYTES = 1500
const TOKEN_BYTES = 300
const OPERATION_BYTES = 700
const ERROR_BYTES = 400
const decoder = new TextDecoder("utf-8", { fatal: true })

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

function negotiate(entries: AcceptEntry[]): Media | undefined {
  if (mediaMatch(entries, "application/graphql-response+json").q > 0) return MODERN
  if (mediaMatch(entries, "application/json").q > 0) return LEGACY
  return undefined
}

function problem(message: string, code: string, locations?: ErrorLike["locations"]): ErrorLike {
  return { message, extensions: { code }, locations }
}

/** An `Error` kept in a cache would keep its stack too. */
const plainError = (error: ErrorLike): ErrorLike => formatError(error, { maskErrors: false })

function jsonParam(text: string, name: string): Record<string, unknown> | undefined {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new ParameterError(400, `The "${name}" parameter is not valid JSON`)
  }
  if (value === null) return undefined
  if (!isObject(value)) throw new ParameterError(400, `The "${name}" parameter must be a JSON object`)
  return value
}

function checkParams(source: Record<string, unknown>): Params {
  const text = (name: string): string | undefined => {
    const value = Object.hasOwn(source, name) ? source[name] : undefined
    if (value === undefined || value === null) return undefined
    if (typeof value !== "string") throw new ParameterError(400, `The "${name}" parameter must be a string`)
    return value
  }
  const object = (name: string): Record<string, unknown> | undefined => {
    const value = Object.hasOwn(source, name) ? source[name] : undefined
    if (value === undefined || value === null) return undefined
    if (!isObject(value)) throw new ParameterError(400, `The "${name}" parameter must be an object`)
    return Object.setPrototypeOf(value, null)
  }
  const query = text("query")
  const documentId = text("documentId")
  if ((query === undefined) === (documentId === undefined)) {
    throw new ParameterError(
      400,
      query === undefined
        ? 'The request needs a "query" or a "documentId"'
        : 'The request cannot have both "query" and "documentId"',
    )
  }
  const operationName = text("operationName")
  const variables = object("variables")
  object("extensions")
  return { query, documentId, operationName, variables }
}

function readQuery(event: HamurEvent): Params {
  const source: Record<string, unknown> = Object.create(null)
  for (const name of ["query", "documentId", "operationName"]) {
    const value = event.url.searchParams.get(name)
    if (value) source[name] = value
  }
  for (const name of ["variables", "extensions"]) {
    const value = event.url.searchParams.get(name)
    if (value) source[name] = jsonParam(value, name)
  }
  return checkParams(source)
}

async function readJson(event: HamurEvent): Promise<Params> {
  const header = event.request.headers.get("content-type")
  const [type = "", ...parameters] = (header ?? "").split(";").map((part) => part.trim())
  const charset = parameters.find((parameter) => parameter.toLowerCase().startsWith("charset="))
  const charsetValue = charset?.slice(8).replace(/^"|"$/g, "").toLowerCase()
  if (type.toLowerCase() !== "application/json" || (charsetValue !== undefined && charsetValue !== "utf-8")) {
    throw new ParameterError(415, "Expected content-type: application/json")
  }
  const raw = await readBodyBytes(event)
  if (!raw) throw new ParameterError(400, "The request body is empty")
  let body: unknown
  try {
    body = JSON.parse(decoder.decode(raw))
  } catch {
    throw new ParameterError(400, "Invalid JSON body")
  }
  if (!isObject(body))
    throw new ParameterError(
      400,
      Array.isArray(body) ? "Batched requests are not supported" : "The body must be a JSON object",
    )
  return checkParams(Object.setPrototypeOf(body, null))
}

export function createGraphQL(options: CreateGraphQLOptions): GraphQLServer {
  return createEndpoint(options, queryCompiler(options))
}

/** `createGraphQL` for a build with `documents: "trusted"`: it answers `documentId` alone, so the query path stays out of the bundle. */
export function createTrustedGraphQL(options: CreateGraphQLOptions): GraphQLServer {
  return createEndpoint(options, undefined)
}

const errorBytes = (errors: ErrorLike[]): number =>
  errors.reduce((bytes, { message }) => bytes + ERROR_BYTES + 2 * message.length, 0)

/** A document that failed validation: its operations by name and type, without what they select. */
function withoutSelections(
  document: DocumentNode,
  limits: Map<OperationDefinitionNode, ErrorLike[]>,
  errors: ErrorLike[],
): Entry {
  const kept = new Map<OperationDefinitionNode, ErrorLike[]>()
  for (const [operation, found] of limits) {
    const selectionSet = { ...operation.selectionSet, selections: [] }
    kept.set({ ...operation, description: undefined, variableDefinitions: [], directives: [], selectionSet }, found)
  }
  return {
    document: { ...document, definitions: [...kept.keys()] },
    errors,
    measurement: { kind: "parsed", limits: kept },
    plans: createPlanStore(),
    costs: new Map(),
  }
}

function queryCompiler(options: CreateGraphQLOptions): CompileQuery | undefined {
  const { config, dev, parse, validate } = options
  if ((config.documents === "trusted" && !dev) || !parse || !validate) return undefined
  const cache = createLRU<string, Entry | ErrorLike>(config.cache.documents, MAX_CACHE_BYTES)
  const encoder = new TextEncoder()
  const introspection = config.introspection && options.introspection !== undefined

  const keep = <T extends Entry | ErrorLike>(query: string, entry: T, bytes: number): T => {
    cache.set(query, entry, ENTRY_BYTES + 2 * query.length + bytes)
    return entry
  }

  const compile = (schema: GraphQLSchema, query: string): Entry | ErrorLike => {
    let document: DocumentNode
    let tokens = 0
    try {
      document = parse(query, {
        maxTokens: config.limits.tokens === false ? undefined : config.limits.tokens,
        onTokens: (count) => (tokens = count),
      })
    } catch (error) {
      // Matched by name: importing the class would pull the lexer into a trusted build, which has no parser.
      if (!(error instanceof Error) || error.name !== "GraphQLSyntaxError") throw error
      const failed = problem(error.message, "GRAPHQL_PARSE_FAILED", (error as GraphQLSyntaxError).locations)
      return keep(query, failed, errorBytes([failed]))
    }
    const limits = new Map<OperationDefinitionNode, ErrorLike[]>()
    for (const definition of document.definitions) {
      if (definition.kind === "OperationDefinition")
        limits.set(definition, checkStaticLimits(document, definition, config.limits, introspection).map(plainError))
    }
    const limitBytes = errorBytes([...limits.values()].flat())
    let errors: ErrorLike[] | undefined
    const entry: Entry = {
      document,
      measurement: { kind: "parsed", limits },
      get errors() {
        if (errors) return errors
        errors = validate(schema, document, { suggestions: config.suggestions, introspection }).map(plainError)
        if (errors.length) {
          const bytes = limits.size * OPERATION_BYTES + limitBytes + errorBytes(errors)
          keep(query, withoutSelections(document, limits, errors), bytes)
        }
        return errors
      },
      plans: createPlanStore((bytes) => cache.grow(query, entry, bytes)),
      costs: new Map(),
    }
    return keep(query, entry, tokens * TOKEN_BYTES + limitBytes)
  }

  return (rt, query) => {
    const { documentBytes } = config.limits
    if (
      query.length > documentBytes ||
      (query.length * 3 > documentBytes && encoder.encode(query).byteLength > documentBytes)
    ) {
      return problem(`The document is larger than the limit of ${documentBytes} bytes.`, "GRAPHQL_PARSE_FAILED")
    }
    const cached = cache.get(query)
    if (cached) return cached
    if (config.documents === "trusted")
      useLogger()
        .child({ name: "hamur" })
        .warn("graphql: a document that is not a trusted document was sent (documents is trusted)")
    return compile(rt.schema, query)
  }
}

function createEndpoint(options: CreateGraphQLOptions, compileQuery: CompileQuery | undefined): GraphQLServer {
  const { config, dev } = options
  const persisted = new Map<string, Entry>()
  const introspection = config.introspection ? options.introspection : undefined
  const load = once(async (): Promise<Runtime> => {
    try {
      const base = loadSchema(options.schema)
      const resolvers = await loadResolvers(options.resolvers, base, options.subscriptions?.loadSubscriber)
      return { schema: introspection ? introspection.extendSchema(base, resolvers) : base, resolvers }
    } catch (error) {
      useLogger().child({ name: "hamur" }).error(error, "graphql: the resolvers could not be loaded")
      throw error
    }
  })

  function httpError(event: HamurEvent, status: number, message: string, allow?: string): Response {
    const headers = new Headers(event.response.headers)
    if (allow) headers.set("allow", allow)
    return errorJson(createError({ status, message: status === 405 ? undefined : message }), headers)
  }

  function send(event: HamurEvent, media: Media, status: number, body: unknown): Response {
    return toResponse(new Response(JSON.stringify(body), { status, headers: { "content-type": media.type } }), event)
  }

  function serverError(event: HamurEvent, media: Media, error?: unknown): Response {
    const message = dev && error instanceof Error ? error.message : MASKED_MESSAGE
    return send(event, media, 500, { errors: [{ message, extensions: { code: "INTERNAL_SERVER_ERROR" } }] })
  }

  function entryFor(rt: Runtime, { documentId, query }: Params): Entry | ErrorLike {
    if (documentId === undefined)
      return compileQuery
        ? compileQuery(rt, query!)
        : problem("Only persisted documents are accepted; send a documentId.", "PERSISTED_DOCUMENT_REQUIRED")
    const { documents } = options
    const found = documents && Object.hasOwn(documents, documentId) && documents[documentId]
    if (!found) return problem(`Unknown document ID "${documentId}".`, "PERSISTED_DOCUMENT_NOT_FOUND")
    const cached = persisted.get(documentId)
    if (cached) return cached
    const entry: Entry = {
      document: found.document,
      measurement: { kind: "built" },
      errors: [],
      plans: createPlanStore(),
      costs: new Map(),
    }
    persisted.set(documentId, entry)
    return entry
  }

  function pickOperation(document: DocumentNode, name: string | undefined): OperationDefinitionNode | ErrorLike {
    const operations = document.definitions.filter((definition) => definition.kind === "OperationDefinition")
    if (name !== undefined) {
      const found = operations.find((operation) => operation.name?.value === name)
      return found ?? problem(`Unknown operation named "${name}".`, "OPERATION_NOT_FOUND")
    }
    if (operations.length === 1) return operations[0]!
    return problem(
      operations.length === 0
        ? "The document contains no operation."
        : "Must provide an operation name if the document contains multiple operations.",
      "OPERATION_NOT_FOUND",
    )
  }

  function admit(event: HamurEvent, media: Media, rt: Runtime, params: Params, stream: boolean): Admitted | Response {
    const fail = (status: 400 | 422, errors: ErrorLike[]) =>
      send(event, media, media.modern ? status : 200, {
        errors: errors.map((error) => formatError(error, { maskErrors: false })),
      })
    const entry = entryFor(rt, params)
    if ("message" in entry) return fail(400, [entry])
    const { document, measurement, plans, costs } = entry
    const operation = pickOperation(document, params.operationName)
    if ("message" in operation) return fail(400, [operation])
    const limits = measurement.kind === "built" ? [] : measurement.limits.get(operation)
    if (limits === undefined) return serverError(event, media)
    if (!limits.length && entry.errors.length) return fail(422, entry.errors)
    if (event.method === "GET" && operation.operation === "mutation")
      return httpError(event, 405, "A mutation cannot be sent with GET", "POST")
    const subscription = operation.operation === "subscription"
    if (subscription && rt.schema.roots.subscription && !stream)
      return httpError(event, 406, "A subscription needs accept: text/event-stream")
    if (!subscription && media === STREAM) return httpError(event, 406, NOT_ACCEPTABLE)

    if (limits.length) return fail(422, limits)

    const types = inputTypesFor(rt.schema, rt.resolvers)
    const { values: variables, errors } = coerceVariableValues(types, operation.variableDefinitions, params.variables)
    if (errors.length) {
      return fail(
        422,
        errors.map(({ message, line, column }) => problem(message, "BAD_USER_INPUT", [{ line, column }])),
      )
    }
    let overCost = costs.get(operation)
    if (overCost === undefined) {
      const error = checkCost(rt.schema, document, operation, config.limits, { cost: config.cost, variables })
      overCost = error ? plainError(error) : null
      if (operation.variableDefinitions.length === 0) costs.set(operation, overCost)
    }
    if (overCost) return fail(422, [overCost])

    return { ...rt, document, operation: operation as Admitted["operation"], plans, variables }
  }

  async function run(event: HamurEvent, media: Media, admitted: Admitted): Promise<Response> {
    const { resolvers, operation } = admitted
    const context = { event, ...(resolvers.context ? await resolvers.context(event) : {}) }
    const args = { ...admitted, context, signal: event.request.signal }
    if (operation.operation === "subscription")
      return options.subscriptions!.serveSubscription({
        event,
        args,
        maskErrors: config.maskErrors,
        heartbeat: config.heartbeat,
        onError: options.onError,
      })
    const result = await execute(args)

    const errors = result.errors?.map((error) => formatError(error, { maskErrors: config.maskErrors }))
    for (const error of result.errors ?? []) {
      if (!error.unexpected) continue
      try {
        await (options.onError ?? ((cause, caller) => reportError(caller, cause, "graphql")))(
          error.cause ?? error,
          event,
        )
      } catch (hookError) {
        useLogger(event).error(hookError, undefined, { phase: "hook" })
      }
    }
    return send(event, media, 200, errors ? { errors, data: result.data } : { data: result.data })
  }

  return {
    path: config.path,
    async serve(event) {
      const method = event.request.method
      if (method !== "GET" && method !== "POST") return httpError(event, 405, "Method Not Allowed", "GET, POST")
      const accept = event.request.headers.get("accept")
      const entries = parseAcceptHeader(accept)
      const stream = !!options.subscriptions && entries.some(({ range, q }) => range === "text/event-stream" && q > 0)
      const media = !accept?.trim() ? LEGACY : (negotiate(entries) ?? (stream ? STREAM : undefined))
      if (!media) return httpError(event, 406, NOT_ACCEPTABLE)

      let rt: Runtime
      try {
        rt = await load()
      } catch (error) {
        return serverError(event, media, error)
      }

      let params: Params
      try {
        params = method === "GET" ? readQuery(event) : await readJson(event)
      } catch (error) {
        if (error instanceof ParameterError) return httpError(event, error.status, error.message)
        if (isHamurError(error)) return errorJson(error, new Headers(event.response.headers))
        throw error
      }
      const admitted = admit(event, media, rt, params, stream)
      return admitted instanceof Response ? admitted : run(event, media, admitted)
    },
  }
}
