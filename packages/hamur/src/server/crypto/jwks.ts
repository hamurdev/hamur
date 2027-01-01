import { DiagnosticError } from "../../shared/diagnostic-link.ts"
import { HAMUR_E2251, HAMUR_E2252 } from "../../shared/diagnostics/texts/server.ts"
import { requestStore } from "../context.ts"
import { perOwner } from "../in-flight.ts"
import { useStorage } from "../storage/index.ts"
import { byKid, JWTError, jwkFits, keyFor, type JWK, type JWTAlgorithm } from "./jws.ts"
import { sha256Sync } from "./sha256.ts"

export interface JWKSOptions {
  jwksUri: string
  /** Seconds the set is kept in the `cache` storage mount; default 600. */
  cacheTtl?: number
}

const FETCH_TIMEOUT = 5_000
const MAX_BYTES = 64 * 1024
const REFETCH_INTERVAL = 60_000
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"])

interface KeySet {
  /** When its fetch started; a set stored by an older version has none. */
  startedAt?: number
  fetchedAt: number
  keys: JWK[]
}

/** A set past its TTL is still used for this long while its URI cannot be fetched (stale on error). */
const STALE_FOR = 3_600_000
/** URIs whose set and fetch times are kept; the least recently used past this is dropped. */
const MAX_URIS = 32
/** The part of its TTL after which a set is fetched again in the background. */
const REFRESH_AT = 0.8

interface UriState {
  set?: KeySet
  /** When the last fetch of the URI by this process ended, whether it succeeded or not, at most `FETCH_TIMEOUT` after its start. */
  attemptedAt?: number
  /** How many fetches of the URI this process has started. */
  fetches?: number
  /** Which of them, counted from 1, gave `set`. */
  setBy?: number
  /** When this process last started a refresh in the background. */
  refreshedAt?: number
  failure?: JWTError
}

interface Fetching {
  startedAt: number
  set: Promise<KeySet>
}

const states = new Map<string, UriState>()
/** The fetch of each URI running for this process, for one request on Workers. */
const inFlightOf = perOwner(() => new Map<string, Fetching>())

/** Runtimes that finish the `waitUntil` work before the answer ends, so a refresh there would hold a request that has its set. */
const ANSWERS_LAST = new Set(["aws-lambda", "lambda-edge", "azure", "stormkit", "edgeone-pages"])
/** Not where the runtime is unknown: outside a request, and with `server.asyncContext: false`. */
const refreshesAhead = (): boolean => {
  const event = requestStore()?.event
  return event !== undefined && !ANSWERS_LAST.has(event.runtime.name)
}

function stateOf(uri: string): UriState {
  let state = states.get(uri)
  if (state) states.delete(uri)
  else state = {}
  states.set(uri, state)
  if (states.size > MAX_URIS) states.delete(states.keys().next().value!)
  return state
}

export const isJWKSOptions = (value: unknown): value is JWKSOptions =>
  typeof value === "object" && value !== null && !Array.isArray(value) && "jwksUri" in value

/** The URI and TTL of a JWKS option, checked at the call. */
export function jwksSource(options: JWKSOptions): { uri: string; ttl: number } {
  let url: URL | undefined
  try {
    url = new URL(options.jwksUri)
  } catch {}
  if (!url || !(url.protocol === "https:" || (url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname))))
    throw new DiagnosticError(HAMUR_E2251, {})
  const ttl = options.cacheTtl ?? 600
  if (typeof ttl !== "number" || !(ttl > 0) || !Number.isFinite(ttl)) throw new DiagnosticError(HAMUR_E2252, {})
  return { uri: url.href, ttl }
}

const storageKey = (uri: string) =>
  `jwks:${Array.from(sha256Sync(new TextEncoder().encode(uri)), (byte) => byte.toString(16).padStart(2, "0")).join("")}`

const isKeySet = (value: unknown): value is KeySet =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as KeySet).fetchedAt === "number" &&
  Array.isArray((value as KeySet).keys)

type Source = { uri: string; ttl: number }

/** The `CryptoKey`s of the set at `uri` that may have signed a token with `alg` and `kid`; a `kid` it lacks fetches the set again, at most once per URI per 60 s. */
export async function jwksKeys(source: Source, alg: JWTAlgorithm, kid: string | undefined): Promise<CryptoKey[]> {
  const state = stateOf(source.uri)
  const keys = await candidates(await current(source, state), alg, kid)
  if (keys.length) return keys
  const again = await candidates(await refreshOrStale(source, state), alg, kid)
  if (!again.length) throw noKey(alg, kid)
  return again
}

function noKey(alg: JWTAlgorithm, kid: string | undefined): JWTError {
  return new JWTError(
    "key",
    kid === undefined ? `no key of the JWKS fits ${alg}` : `no key of the JWKS has the token's kid and fits ${alg}`,
  )
}

async function candidates(set: KeySet, alg: JWTAlgorithm, kid: string | undefined): Promise<CryptoKey[]> {
  const keys: CryptoKey[] = []
  for (const jwk of byKid(set.keys, kid, (key) => key.kid)) {
    if (!jwkFits(jwk, alg, "verify")) continue
    const key = await keyFor(jwk, alg, "verify").catch(() => undefined)
    if (key) keys.push(key)
  }
  return keys
}

const fresh = (set: KeySet, ttl: number): boolean => Date.now() < set.fetchedAt + ttl * 1000
const aging = (set: KeySet, ttl: number): boolean => Date.now() >= set.fetchedAt + ttl * 1000 * REFRESH_AT
const usable = (set: KeySet, ttl: number): boolean => Date.now() < set.fetchedAt + ttl * 1000 + STALE_FOR

/**
 * A set within its TTL, refreshed in the background once it is aging. Past the TTL the caller waits for the fetch, except in the
 * `FETCH_TIMEOUT` after the pause of the last one: there the last set serves while the next fetch runs. Neither happens where
 * `refreshesAhead` is false.
 */
async function current(source: Source, state: UriState): Promise<KeySet> {
  if (!state.set || !fresh(state.set, source.ttl)) await adoptStored(source, state)
  if (state.set && fresh(state.set, source.ttl)) {
    if (aging(state.set, source.ttl) && refreshesAhead()) refreshInBackground(source, state)
    return state.set
  }
  if (
    state.set &&
    usable(state.set, source.ttl) &&
    Date.now() - (state.attemptedAt ?? -Infinity) < REFETCH_INTERVAL + FETCH_TIMEOUT &&
    refreshesAhead()
  ) {
    refreshInBackground(source, state)
    return state.set
  }
  return refreshOrStale(source, state)
}

async function storedSet(uri: string): Promise<KeySet | undefined> {
  const stored = await useStorage("cache")
    .getItem(storageKey(uri))
    .catch(() => undefined)
  return isKeySet(stored) ? stored : undefined
}

/** Whether the fetch of the set, by any process, started after `startedAt`; a start in the future is of a clock that is ahead and says nothing. */
const startedLater = (set: KeySet | undefined, startedAt: number): set is KeySet =>
  typeof set?.startedAt === "number" && set.startedAt > startedAt && set.startedAt <= Date.now()

/** Takes the set another process stored when it is newer than this one's. */
async function adoptStored(source: Source, state: UriState): Promise<void> {
  const stored = await storedSet(source.uri)
  if (stored && (!state.set || stored.fetchedAt > state.set.fetchedAt)) state.set = stored
}

/** Starts at most one refresh per URI per 60 s; a failed one leaves the set as it is. */
function refreshInBackground(source: Source, state: UriState): void {
  const now = Date.now()
  if (now - Math.max(state.attemptedAt ?? -Infinity, state.refreshedAt ?? -Infinity) < REFETCH_INTERVAL) return
  state.refreshedAt = now
  const refresh = async () => {
    await adoptStored(source, state)
    if (!state.set || aging(state.set, source.ttl)) await refreshOrStale(source, state)
  }
  const running = refresh().catch(() => {})
  requestStore()?.event?.waitUntil(running)
}

/** A new set, fetched at most once per URI per 60 s; while it cannot be fetched, the last set within its TTL and an hour more. */
async function refreshOrStale(source: Source, state: UriState): Promise<KeySet> {
  const inFlight = inFlightOf()
  let running = inFlight?.get(source.uri)
  // A process frozen between requests resumes with its fetch still pending: that fetch ended at its timeout, and what it brings is old.
  if (running && Date.now() >= running.startedAt + FETCH_TIMEOUT) {
    endedAt(state, running.startedAt)
    inFlight?.delete(source.uri)
    running = undefined
  }
  if (!running) {
    if (Date.now() - (state.attemptedAt ?? -Infinity) < REFETCH_INTERVAL) {
      if (state.set && usable(state.set, source.ttl)) return state.set
      throw state.failure ?? new JWTError("key", "the JWKS was fetched less than 60 s ago")
    }
    const startedAt = Date.now()
    const set = load(source, state, startedAt).finally(() => {
      if (inFlight?.get(source.uri)?.startedAt === startedAt) inFlight.delete(source.uri)
    })
    running = { startedAt, set }
    inFlight?.set(source.uri, running)
  }
  try {
    return await running.set
  } catch (error) {
    if (state.set && usable(state.set, source.ttl)) return state.set
    throw error
  }
}

/** Notes the end of the fetch that began at `startedAt` and gives its time. */
function endedAt(state: UriState, startedAt: number): number {
  const end = Math.min(Date.now(), startedAt + FETCH_TIMEOUT)
  state.attemptedAt = Math.max(state.attemptedAt ?? -Infinity, end)
  return end
}

async function load(source: Source, state: UriState, startedAt: number): Promise<KeySet> {
  const fetchNumber = (state.fetches = (state.fetches ?? 0) + 1)
  let end: number
  let keys: JWK[]
  try {
    keys = await fetchKeys(source.uri)
  } catch (error) {
    state.failure = error as JWTError
    throw error
  } finally {
    end = endedAt(state, startedAt)
  }
  const set: KeySet = { startedAt, fetchedAt: end, keys }
  const overdue = end >= startedAt + FETCH_TIMEOUT
  // On Workers a request does not see the fetch of another one, which may start later and end first.
  const passed = fetchNumber < (state.setBy ?? 0) || startedLater(state.set, startedAt)
  if (state.set && (passed || (overdue && state.set.fetchedAt > end))) return state.set
  state.setBy = fetchNumber
  state.set = set
  state.failure = undefined
  const stored = await storedSet(source.uri)
  if (startedLater(stored, startedAt)) {
    if (state.set === set) state.set = stored
    return state.set
  }
  await useStorage("cache")
    .setItem(storageKey(source.uri), set, { ttl: source.ttl + STALE_FOR / 1000 })
    .catch(() => {})
  return set
}

/** RFC 7517 §5: the keys of the set; keys of a type this module does not use, and symmetric keys, which a published set must not hold, are left out. */
async function fetchKeys(uri: string): Promise<JWK[]> {
  let text: string
  try {
    const response = await fetch(uri, {
      headers: { accept: "application/jwk-set+json, application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(FETCH_TIMEOUT),
    })
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {})
      throw new JWTError("key", `the JWKS answered ${response.status}`)
    }
    text = await readLimited(response)
  } catch (error) {
    if (error instanceof JWTError) throw error
    throw new JWTError("key", `the JWKS could not be fetched: ${(error as Error)?.message ?? String(error)}`)
  }
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    throw new JWTError("key", "the JWKS is not JSON")
  }
  const keys = (body as { keys?: unknown } | null)?.keys
  if (typeof body !== "object" || body === null || !Array.isArray(keys))
    throw new JWTError("key", "the JWKS is not { keys: JWK[] }")
  return keys.filter(
    (key): key is JWK => typeof key === "object" && key !== null && typeof key.kty === "string" && key.kty !== "oct",
  )
}

async function readLimited(response: Response): Promise<string> {
  const declared = Number(response.headers.get("content-length"))
  if (declared > MAX_BYTES) {
    await response.body?.cancel().catch(() => {})
    throw new JWTError("key", "the JWKS is over 64 KB")
  }
  const chunks: Uint8Array[] = []
  let total = 0
  const reader = response.body?.getReader()
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.length
      if (total > MAX_BYTES) {
        await reader.cancel().catch(() => {})
        throw new JWTError("key", "the JWKS is over 64 KB")
      }
      chunks.push(value)
    }
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    throw new JWTError("key", "the JWKS is not UTF-8")
  }
}
