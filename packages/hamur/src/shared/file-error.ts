import { CDN_CACHE_HEADERS } from "./shells.ts"

const FILE_ERROR = /* @__PURE__ */ Symbol.for("hamur.file-error")

/** Handler modules and the server entry can load separate copies of the file reader. */
export function fileError(status: 412 | 416, headers: Headers): Response {
  headers.delete("etag")
  const response = new Response(null, { status, headers })
  Object.defineProperty(response, FILE_ERROR, { value: true })
  return withoutFileLifetime(response)
}

export function withoutFileLifetime(response: Response, cdnCacheHeader?: string): Response {
  if (FILE_ERROR in response) {
    const { headers } = response
    headers.delete("cache-control")
    headers.delete("expires")
    headers.delete("x-accel-expires")
    for (const name of CDN_CACHE_HEADERS) headers.delete(name)
    if (cdnCacheHeader) headers.delete(cdnCacheHeader)
  }
  return response
}
