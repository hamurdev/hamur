import { DiagnosticError, fetchS3, md5 } from "hamur/server/internal"
import { presignS3, type S3Credentials } from "hamur/server"
import { putStream, invalidUpload, uploadNotFound, type OpenDriver } from "../runtime/driver.ts"
import type { BlobDriver, BlobListItem, BlobObject, BlobUploadedPart, BlobWrite, ResolvedBlobDriver } from "../types.ts"
import { HAMUR_E5208 } from "../diagnostics/HAMUR_E5208.ts"

type S3Config = Extract<ResolvedBlobDriver, { driver: "s3" }>

const META_PREFIX = "x-amz-meta-"
const CONCURRENCY = 16
/** DeleteObjects takes at most 1000 keys in one request. */
const DELETE_BATCH = 1000
/** Refusals of DeleteObjects that say nothing about the service itself, so the next delete asks again. */
const PASSING = new Set(["RequestTimeout", "OperationAborted", "NoSuchBucket"])
/** Keys XML cannot hold, or whose edge spaces or line ends an XML parser may drop and so name another object. */
const NOT_IN_XML = /[\0-\x1f\ufffe\uffff]|^\s|\s$/
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }

const xmlText = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos);/gi, (_, name: string) =>
    name[0] === "#"
      ? String.fromCodePoint(
          name[1] === "x" || name[1] === "X" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1)),
        )
      : ENTITIES[name.toLowerCase()]!,
  )
const xmlTag = (xml: string, name: string) => {
  const found = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml)?.[1]
  return found === undefined ? undefined : xmlText(found)
}
const xmlTags = (xml: string, name: string) =>
  [...xml.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "g"))].map((match) => match[1]!)
const xmlEscape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
const urlDecoded = (text: string) => decodeURIComponent(text.replace(/\+/g, " "))

const OPTION_ENV = {
  bucket: "BUCKET",
  region: "REGION",
  endpoint: "ENDPOINT",
  accessKeyId: "ACCESS_KEY_ID",
  secretAccessKey: "SECRET_ACCESS_KEY",
  sessionToken: "SESSION_TOKEN",
} as const

/**
 * One object per pathname at `<base><pathname>`, no envelope; the type, ETag, upload time and `x-amz-meta-*` are the
 * object's own. Every request is signed by `signS3Request` over `fetch`, on every preset. A stream that does not end within
 * 10 MiB is written as a multipart upload in 10 MiB parts. Options not given come from `S3_*`/`AWS_*` in the environment.
 */
export const openS3Driver: OpenDriver<S3Config> = (config, secret) => {
  const { base } = config
  let resolved: S3Credentials | undefined
  const credentials = () => {
    if (resolved) return resolved
    const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {}
    const values: Record<string, string | undefined> = {}
    for (const [option, name] of Object.entries(OPTION_ENV) as [keyof typeof OPTION_ENV, string][])
      values[option] = secret(option, config[option]) ?? env[`S3_${name}`] ?? env[`AWS_${name}`]
    for (const option of ["bucket", "accessKeyId", "secretAccessKey"] as const) {
      if (!values[option])
        throw new DiagnosticError(HAMUR_E5208, {
          subject: "The s3 blob driver",
          requirement: `blob.${option} (or S3_${OPTION_ENV[option]} / AWS_${OPTION_ENV[option]} in the environment)`,
        })
    }
    return (resolved = {
      ...(values as unknown as S3Credentials),
      ...(config.virtualHostedStyle === undefined ? {} : { virtualHostedStyle: config.virtualHostedStyle }),
    })
  }

  async function send(
    method: string,
    key: string,
    init: { query?: Record<string, string>; headers?: HeadersInit; body?: BodyInit | null } = {},
  ): Promise<Response> {
    return fetchS3(credentials(), { method, key, ...init })
  }

  async function failure(method: string, key: string, response: Response): Promise<Error> {
    const body = method === "HEAD" ? "" : await response.text()
    const code = xmlTag(body, "Code")
    const message = xmlTag(body, "Message")
    const error = new Error(
      `S3 ${method} s3://${credentials().bucket}/${key} failed: ${response.status} ${code ?? response.statusText}${message ? `: ${message}` : ""}`,
    )
    return Object.assign(error, { code: code ?? `HTTP${response.status}`, status: response.status })
  }

  function objectOf(pathname: string, headers: Headers): BlobObject {
    const customMetadata: Record<string, string> = {}
    for (const [name, value] of headers)
      if (name.startsWith(META_PREFIX)) customMetadata[name.slice(META_PREFIX.length)] = value
    return {
      pathname,
      contentType: headers.get("content-type") ?? "application/octet-stream",
      size: Number(headers.get("content-length") ?? 0),
      etag: headers.get("etag") ?? "",
      uploadedAt: new Date(headers.get("last-modified") ?? 0),
      customMetadata,
    }
  }

  const writeHeaders = (write: BlobWrite) => ({
    "content-type": write.contentType,
    ...Object.fromEntries(
      Object.entries(write.customMetadata).map(([name, value]) => [`${META_PREFIX}${name}`, value]),
    ),
  })

  async function head(pathname: string): Promise<BlobObject | undefined> {
    const key = `${base}${pathname}`
    const response = await send("HEAD", key)
    if (response.status === 404) return undefined
    if (!response.ok) throw await failure("HEAD", key, response)
    return objectOf(pathname, response.headers)
  }

  async function putOnce(key: string, body: Uint8Array | Blob, write: BlobWrite): Promise<void> {
    const response = await send("PUT", key, { headers: writeHeaders(write), body: body as BodyInit })
    if (!response.ok) throw await failure("PUT", key, response)
    await response.body?.cancel()
  }

  async function createUpload(key: string, write: BlobWrite): Promise<string> {
    const created = await send("POST", key, { query: { uploads: "" }, headers: writeHeaders(write) })
    if (!created.ok) throw await failure("POST", key, created)
    const uploadId = xmlTag(await created.text(), "UploadId")
    if (!uploadId) throw new Error(`S3 POST s3://${credentials().bucket}/${key} gave no UploadId`)
    return uploadId
  }

  async function uploadPart(key: string, uploadId: string, partNumber: number, body: Uint8Array): Promise<string> {
    const response = await send("PUT", key, {
      query: { partNumber: String(partNumber), uploadId },
      body: body as Uint8Array<ArrayBuffer>,
    })
    if (!response.ok) throw await failure("PUT", key, response)
    await response.body?.cancel()
    return response.headers.get("etag") ?? ""
  }

  async function completeUpload(key: string, uploadId: string, parts: BlobUploadedPart[]): Promise<void> {
    const xml = `<CompleteMultipartUpload>${parts.map((part) => `<Part><PartNumber>${part.partNumber}</PartNumber><ETag>${xmlEscape(part.etag)}</ETag></Part>`).join("")}</CompleteMultipartUpload>`
    const done = await send("POST", key, {
      query: { uploadId },
      headers: { "content-type": "application/xml" },
      body: xml,
    })
    if (!done.ok) throw await failure("POST", key, done)
    const text = await done.text()
    const code = xmlTag(text, "Code")
    // CompleteMultipartUpload can answer 200 with an <Error> body
    if (code)
      throw Object.assign(
        new Error(`S3 POST s3://${credentials().bucket}/${key} failed: 200 ${code}: ${xmlTag(text, "Message") ?? ""}`),
        { code, status: 200 },
      )
  }

  async function abortUpload(key: string, uploadId: string): Promise<void> {
    const response = await send("DELETE", key, { query: { uploadId } })
    if (!response.ok && response.status !== 404) throw await failure("DELETE", key, response)
    await response.body?.cancel()
  }

  /** A part step's S3 error as the step's answer: a missing upload is a 404, a part S3 refuses for what the client listed a 400. */
  const stepError = (error: unknown): unknown => {
    const code = (error as { code?: string }).code
    if (code === "NoSuchUpload") return uploadNotFound()
    if (code === "InvalidPart" || code === "InvalidPartOrder" || code === "EntityTooSmall") return invalidUpload(error)
    return error
  }

  async function deleteOne(key: string): Promise<void> {
    const response = await send("DELETE", key)
    if (!response.ok && response.status !== 404) throw await failure("DELETE", key, response)
    await response.body?.cancel()
  }

  /** The error of the first key that was not deleted, or `"refused"` when the service does not take this request, `"passing"` when it may take the next. */
  async function deleteMany(keys: string[]): Promise<Error | "refused" | "passing" | undefined> {
    const objects = keys.map((key) => `<Object><Key>${xmlEscape(key)}</Key></Object>`).join("")
    const body = new TextEncoder().encode(`<Delete><Quiet>true</Quiet>${objects}</Delete>`)
    const response = await send("POST", "", {
      query: { delete: "" },
      // S3's reference requires Content-MD5 here, whatever other checksum is sent
      headers: { "content-type": "application/xml", "content-md5": btoa(String.fromCharCode(...md5(body))) },
      body,
    })
    const { status } = response
    if (!response.ok && status !== 501 && (status < 400 || status >= 500 || status === 408 || status === 429))
      throw await failure("POST", "", response)
    const text = await response.text()
    if (!response.ok || !/<DeleteResult[\s/>]/.test(text))
      return PASSING.has(xmlTag(text, "Code") ?? "") ? "passing" : "refused"
    for (const error of xmlTags(text, "Error")) {
      const code = xmlTag(error, "Code") ?? ""
      if (code === "NoSuchKey") continue
      return Object.assign(
        new Error(
          `S3 DELETE s3://${credentials().bucket}/${xmlTag(error, "Key") ?? ""} failed: 200 ${code}: ${xmlTag(error, "Message") ?? ""}`,
        ),
        { code, status: 200 },
      )
    }
  }

  async function withLimit<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
    const results: R[] = new Array(items.length)
    let next = 0
    const worker = async () => {
      while (next < items.length) {
        const at = next++
        results[at] = await run(items[at]!)
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker))
    return results
  }

  /** False once the service refused DeleteObjects and then took the same keys one by one. */
  let takesMany = true

  const driver: BlobDriver = {
    name: "s3",
    async put(pathname, body, write) {
      const key = `${base}${pathname}`
      if (body instanceof ReadableStream) {
        await putStream(
          body,
          (bytes) => putOnce(key, bytes, write),
          async () => {
            const uploadId = await createUpload(key, write)
            return {
              uploadPart: async (partNumber, bytes) => ({
                partNumber,
                etag: await uploadPart(key, uploadId, partNumber, bytes),
              }),
              complete: (parts) => completeUpload(key, uploadId, parts),
              abort: () => abortUpload(key, uploadId),
            }
          },
        )
      } else {
        await putOnce(key, body, write)
      }
      const stored = await head(pathname)
      if (!stored) throw new Error(`S3 PUT s3://${credentials().bucket}/${key} succeeded but HEAD found no object`)
      return stored
    },
    async get(pathname) {
      const key = `${base}${pathname}`
      const response = await send("GET", key)
      if (!response.ok) {
        const error = await failure("GET", key, response)
        if ((error as Error & { code: string }).code === "NoSuchKey") return undefined
        throw error
      }
      const type = response.headers.get("content-type") ?? "application/octet-stream"
      return new Blob([await response.arrayBuffer()], { type })
    },
    head,
    async list({ prefix, limit, cursor, folded }) {
      const query: Record<string, string> = {
        "list-type": "2",
        "encoding-type": "url",
        prefix: `${base}${prefix}`,
        "max-keys": String(limit),
      }
      if (folded) query.delimiter = "/"
      if (cursor) query["continuation-token"] = cursor
      const response = await send("GET", "", { query })
      if (!response.ok) throw await failure("GET", "", response)
      const xml = await response.text()
      const own = (key: string) => urlDecoded(key).slice(base.length)
      const blobs = xmlTags(xml, "Contents").flatMap((contents): BlobListItem[] => {
        const key = xmlTag(contents, "Key")
        if (key === undefined) return []
        return [
          {
            pathname: own(key),
            size: Number(xmlTag(contents, "Size") ?? 0),
            etag: xmlTag(contents, "ETag") ?? "",
            uploadedAt: new Date(xmlTag(contents, "LastModified") ?? 0),
          },
        ]
      })
      const folders = xmlTags(xml, "CommonPrefixes").flatMap((prefixes) => {
        const name = xmlTag(prefixes, "Prefix")
        return name === undefined ? [] : [own(name)]
      })
      const next = xmlTag(xml, "IsTruncated") === "true" ? xmlTag(xml, "NextContinuationToken") : undefined
      return { blobs, hasMore: next !== undefined, ...(next ? { cursor: next } : {}), ...(folded ? { folders } : {}) }
    },
    async delete(paths) {
      const keys = paths.map((pathname) => `${base}${pathname}`)
      const single = keys.filter((key) => NOT_IN_XML.test(key))
      const many = keys.filter((key) => !NOT_IN_XML.test(key))
      let refused = !takesMany
      let passing = false
      let failed: Error | undefined
      for (let at = 0; at < many.length; at += DELETE_BATCH) {
        const group = many.slice(at, at + DELETE_BATCH)
        const alone = refused || passing || group.length === 1
        const answer = alone ? undefined : await deleteMany(group)
        if (answer === "refused") refused = true
        else if (answer === "passing") passing = true
        else failed ??= answer
        if (refused || passing || group.length === 1) single.push(...group)
      }
      await withLimit(single, deleteOne)
      if (refused) takesMany = false
      if (failed) throw failed
    },
    async open(pathname, etag, range) {
      const key = `${base}${pathname}`
      const response = await send("GET", key, {
        headers: { "if-match": etag, ...(range ? { range: `bytes=${range.start}-${range.end}` } : {}) },
      })
      if (response.status === 412) {
        await response.body?.cancel()
        return "changed"
      }
      if (!response.ok) {
        const error = await failure("GET", key, response)
        if ((error as Error & { code: string }).code === "NoSuchKey") return undefined
        throw error
      }
      return response.body as ReadableStream<Uint8Array>
    },
    async presign(pathname, request) {
      return presignS3(credentials(), { ...request, key: `${base}${pathname}` })
    },
    multipart: {
      create: (pathname, write) => createUpload(`${base}${pathname}`, write),
      async uploadPart(pathname, uploadId, partNumber, body) {
        return uploadPart(`${base}${pathname}`, uploadId, partNumber, body).catch((error: unknown) =>
          Promise.reject(stepError(error)),
        )
      },
      async complete(pathname, uploadId, parts) {
        await completeUpload(`${base}${pathname}`, uploadId, parts).catch((error: unknown) =>
          Promise.reject(stepError(error)),
        )
        const stored = await head(pathname)
        if (!stored)
          throw new Error(`S3 POST s3://${credentials().bucket}/${base}${pathname} completed but HEAD found no object`)
        return stored
      },
      abort: (pathname, uploadId) => abortUpload(`${base}${pathname}`, uploadId),
    },
  }
  return driver
}

export default openS3Driver
