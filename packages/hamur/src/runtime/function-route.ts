import { createError } from "../app/error.ts"
import type { HamurRedirect } from "../app/redirect.ts"
import type { IsError } from "../app/serialized.ts"
import { bodyBytes, declaredAbove } from "../server/body.ts"
import { inputOf, eventInternals, type HamurEvent } from "../server/event.ts"
import type { ValidationIssue } from "../server/handler.ts"
import { routeParams } from "../server/routes.ts"
import { readQuery, type QueryRecord } from "../shared/query.ts"
import type { TaintCheck } from "../shared/stringify.ts"

const JSON_TYPE = "application/json"

/** Sets one key of the input: a `__proto__` key stays an own property. */
function put(target: Record<string, unknown>, key: string, value: unknown): void {
  if (key === "__proto__")
    Object.defineProperty(target, key, { value, writable: true, enumerable: true, configurable: true })
  else target[key] = value
}

type Digit = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9"
type NameOf<S extends string, Name extends string = ""> = S extends `${infer C}${infer Rest}`
  ? C extends "_" | Digit
    ? NameOf<Rest, `${Name}${C}`>
    : Lowercase<C> extends Uppercase<C>
      ? Name
      : NameOf<Rest, `${Name}${C}`>
  : Name

/** The parameter names of a literal route, `never` for a route with none or a `string`. */
export type RouteParams<R extends string> = string extends R
  ? never
  : R extends `${string}:${infer Rest}`
    ? NameOf<Rest> | RouteParams<Rest>
    : never

/** A definition whose route cannot work: not callable, so the misuse fails where it is used, and the message is in the error. */
export interface RefusedHandler<Message> {
  readonly refused: Message
}

type NotJson<What extends string> = `returned ${What}, which JSON cannot carry; return plain data on a route`
type Depths = [never, 0, 1, 2, 3, 4, 5, 6, 7]
type JsonItem<T, D extends number> = 0 extends 1 & T
  ? never
  : T extends undefined
    ? NotJson<"undefined as an array item">
    : JsonRefusal<T, D>

/** The types `checkJsonValue` refuses, as it names them; past the depth, the run-time check alone. */
type JsonRefusal<T, D extends number = 8> = [D] extends [never]
  ? never
  : 0 extends 1 & T
    ? never
    : T extends bigint
      ? NotJson<"a bigint">
      : T extends symbol
        ? NotJson<"a symbol">
        : T extends Function
          ? NotJson<"a function">
          : T extends { toJSON(...args: never[]): unknown } | Response | Blob | HamurRedirect
            ? never
            : T extends ReadableStream<infer Chunk> | AsyncIterable<infer Chunk>
              ? JsonRefusal<Chunk, Depths[D]>
              : T extends readonly (infer Item)[]
                ? JsonItem<Item, Depths[D]>
                : T extends Map<any, any>
                  ? NotJson<"an instance of Map">
                  : T extends Set<any>
                    ? NotJson<"an instance of Set">
                    : T extends WeakMap<any, any> | WeakSet<any>
                      ? NotJson<"an instance of WeakMap or WeakSet">
                      : T extends RegExp
                        ? NotJson<"an instance of RegExp">
                        : IsError<T> extends true
                          ? NotJson<"an instance of Error">
                          : T extends ArrayBuffer | ArrayBufferView
                            ? NotJson<"an instance of a binary view">
                            : T extends object
                              ? { [K in keyof T]-?: JsonRefusal<T[K], Depths[D]> }[keyof T]
                              : never

/** `T` when a route's JSON answer carries it, else the message; a class shows as the methods on it. */
export type JsonSafe<T> = [JsonRefusal<T>] extends [never] ? T : RefusedHandler<JsonRefusal<T>>

type MissingParam<R extends string, I> = unknown extends I ? never : Exclude<RouteParams<R>, keyof I>
type RouteAnswer<Raw, O, F> = Raw extends true ? F : [JsonRefusal<O>] extends [never] ? F : JsonSafe<O>

/** What `defineHandler` gives for a `route`; without one, `F`. */
export type RouteChecked<R extends string, Raw, I, O, F> = string extends R
  ? F
  : [MissingParam<R, I>] extends [never]
    ? RouteAnswer<Raw, O, F>
    : RefusedHandler<`route "${R}" has parameter "${MissingParam<R, I>}", which input does not declare`>

/** The query of a serialized URL: a name is a string, or `string[]` when repeated; `undefined` without one. */
function queryOf(url: string, read?: QueryRecord): Record<string, unknown> | undefined {
  const start = url.indexOf("?")
  const hash = url.indexOf("#")
  if (start === -1 || (hash !== -1 && hash < start)) return undefined
  return readQuery(url.slice(start, hash === -1 ? undefined : hash), read)
}

function refused(event: HamurEvent): never {
  const { method } = inputOf(event)
  const { headers } = event.response
  if (method === "POST") headers.set("accept-post", JSON_TYPE)
  if (method === "PATCH") headers.set("accept-patch", JSON_TYPE)
  if (method === "QUERY") headers.set("accept-query", JSON_TYPE)
  throw createError({ status: 415 })
}

const NO_BODY = new Set(["GET", "HEAD", "OPTIONS"])

const utf8 = new TextDecoder()

/** The body is `JSON.parse`d, never read with the wire codec. */
function parsed(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(utf8.decode(bytes))
  } catch {
    throw createError({ status: 400, message: "Invalid JSON body" })
  }
}

/** The `in` of an issue, from the first key of its path. */
export type InputSource = (key: string | number | undefined) => ValidationIssue["in"]

/** Where each key of a route's input came from. */
export interface SourcedInput {
  readonly source: InputSource
}

export interface RouteInput extends SourcedInput {
  input: unknown
}

/** Merge URL fields before opening the body. Raw handlers own the request stream. */
export async function readRoute<T>(
  event: HamurEvent,
  params: Record<string, string | string[]>,
  route: string,
  options: { raw: boolean; queryRecord?: QueryRecord | undefined },
  answer: (sent: RouteInput) => T | Promise<T>,
): Promise<T> {
  const query = queryOf(inputOf(event).url, options.queryRecord)
  const body = !options.raw && !NO_BODY.has(inputOf(event).method)
  const fields: Record<string, unknown> = {}
  const fromURL = (key: string) =>
    Object.hasOwn(params, key) ? "path" : query && Object.hasOwn(query, key) ? "query" : undefined
  const source: InputSource = (key) => {
    const name = String(key)
    const sent = fromURL(name)
    if (sent === "path" || routeParams(route).includes(name)) return "params"
    return sent ?? (body ? "body" : "query")
  }
  function merge(origin: "path" | "query" | "body", values: object) {
    for (const key of Object.keys(values)) {
      const value = Reflect.get(values, key)
      const earlier = fromURL(key)
      if (!earlier || earlier === origin) put(fields, key, value)
      else if (String(fields[key]) !== String(value))
        throw createError({
          status: 400,
          message: "Input " + JSON.stringify(key) + " differs between " + earlier + " and " + origin,
        })
    }
  }
  merge("path", params)
  if (query) merge("query", query)
  const sent = { input: fields, source }
  if (!body) return answer(sent)
  const { request } = event
  const length = request.headers.get("content-length")
  if (length === "0") return answer(sent)
  const [media = ""] = (request.headers.get("content-type") ?? "").split(";")
  const type = media.trim().toLowerCase()
  // Inspecting a native request body can create its stream.
  if (
    (length === null || type !== JSON_TYPE || declaredAbove(length, eventInternals(event).maxBodySize)) &&
    request.body === null
  )
    return answer(sent)
  if (type && type !== JSON_TYPE) refused(event)
  const bytes = await bodyBytes(event, undefined, length)
  if (!bytes?.length) return answer(sent)
  if (!type) refused(event)
  const value = parsed(bytes)
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    merge("body", value)
    return answer(sent)
  }
  if (Object.keys(fields).length)
    throw createError({
      status: 400,
      message: "The body must be a JSON object: this route also takes input from its path or query",
    })
  return answer({ input: value, source })
}

export function routeReader(route: string, raw: boolean) {
  return (event: HamurEvent, params: Record<string, string | string[]>) =>
    readRoute(event, params, route, { raw }, (sent) => sent)
}

function refusal(label: string, what: string, path: string): TypeError {
  return new TypeError(`${label} returned ${what} at ${path}, which JSON cannot carry; return plain data on a route`)
}

/** What `JSON.stringify` would lose or throw on, refused before it runs; the type check sees only the declared type. */
export function checkJsonValue(value: unknown, root: string, label: string, taint?: TaintCheck): void {
  const keys: Array<string | number> = []

  const parents = new Set<object>()
  const path = () => root + keys.map((key) => (typeof key === "number" ? "[" + key + "]" : "." + key)).join("")
  const check = (item: unknown): void => {
    if (item === null || typeof item === "boolean") return
    if (typeof item === "string") return taint?.(item, path)
    if (typeof item === "number") {
      if (!Number.isFinite(item)) throw refusal(label, String(item), path())
      return
    }
    if (typeof item !== "object") throw refusal(label, item === undefined ? "undefined" : `a ${typeof item}`, path())
    taint?.(item, path)
    if (typeof Reflect.get(item, "toJSON") === "function") {
      const json = Reflect.apply(Reflect.get(item, "toJSON"), item, [])
      if (json !== item && json !== undefined) check(json)
      return
    }
    if (parents.has(item)) throw refusal(label, "a cycle", path())
    const prototype = Object.getPrototypeOf(item)
    const array = Array.isArray(item)
    if (!array && prototype !== Object.prototype && prototype !== null)
      throw refusal(label, `an instance of ${prototype.constructor?.name ?? "a class"}`, path())

    parents.add(item)
    if (array) {
      item.forEach((one, index) => {
        keys.push(index)
        check(one)
        keys.pop()
      })
    } else {
      for (const key of Object.keys(item)) {
        const one = Reflect.get(item, key)
        if (one === undefined) continue
        taint?.(key, path)
        keys.push(key)
        check(one)
        keys.pop()
      }
    }
    parents.delete(item)
  }
  check(value)
}

/** The text of a route's JSON answer. */
export function routeJson(value: unknown, label: string, taint?: TaintCheck): string {
  checkJsonValue(value, "output", label, taint)
  return JSON.stringify(value) ?? "null"
}
