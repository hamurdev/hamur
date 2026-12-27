import type { NavigatorHost } from "./index.ts"
import type { DataResult } from "../data.ts"
import type { LazyRoute, TableMatch } from "../routes.ts"
import type { PayloadSource } from "./payload.ts"

/** A payload file's `fetch` rejected with a `TypeError`; its URL is always valid, so it is the network. */
const networkFailure = (error: unknown) => error instanceof TypeError

export function createDataRequest(context: NavigatorHost) {
  const {
    baseURL,
    fetcher,
    offlineRetry,
    features,
    heldPayloads,
    readPart,
    withList,
    needsNoFile,
    payloadQuery,
    middlewareApplies,
    isPrerenderedData,
    fetchData,
    fetchPayload,
    payloadURL,
    isEmptyPayload,
    EMPTY_PAYLOAD,
  } = context

  /** The payload file a static build's page of `match` is read from, or `EMPTY_PAYLOAD` when the payload list names its key empty or the page needs no file. */
  function staticSource(match: TableMatch): PayloadSource | Promise<PayloadSource> {
    const { path } = match
    const source = (none: boolean): PayloadSource => (none ? EMPTY_PAYLOAD : payloadURL(baseURL, path))
    const none = needsNoFile(match)
    if (none === undefined) return withList((list) => source(!!list && isEmptyPayload(path, list.empty)))
    return typeof none === "boolean" ? source(none) : none.then(source)
  }

  /** A file's `$async` entries are the build's answer for the URL only when it has no query key beyond its payload key's, since a handler may read any key. */
  function primesAsync(url: URL, chain: LazyRoute[]): boolean {
    const own = new URLSearchParams(payloadQuery(url.search, chain, middlewareApplies(chain) === true))
    return [...new URLSearchParams(url.search).keys()].every((key) => own.has(key))
  }

  /** `request`, waited out offline when `app.offlineRetry` is on. */
  const retry = offlineRetry ? features.offlineRetry : undefined
  const sendData = (request: () => Promise<DataResult>, signal?: AbortSignal) =>
    retry ? retry.retryOffline(request, networkFailure, signal) : request()
  /** A payload file's answer, held for the life of the document; an answer of another build drops every held one. */
  function readFile(path: string, priority?: RequestPriority): Promise<DataResult> {
    return heldPayloads.read(path, async () => {
      const result = await (isPrerenderedData()
        ? sendData(() => fetchData(path, undefined, fetcher, undefined, readPart, priority))
        : fetchPayload(path, undefined, fetcher, readPart, priority))
      if (result.type === "reload") heldPayloads.clear()
      return result
    })
  }

  return { staticSource, primesAsync, readFile }
}
