import { expect, test } from "bun:test"
import { fromResponse as lambda } from "./aws-lambda.ts"
import { fromResponse as edge } from "./lambda-edge.ts"
import { wireBody } from "./lambda-shared.ts"
import stormkit from "./stormkit.ts"

for (const [name, bytes, body, binary] of [
  ["a lone byte order mark", [239, 187, 191], "\uFEFF", false],
  ["a leading byte order mark", [239, 187, 191, 97], "\uFEFFa", false],
  ["invalid UTF-8", [255], "/w==", true],
] as const) {
  test(`buffered text preserves ${name}`, async () => {
    const response = () => new Response(new Uint8Array(bytes), { headers: { "content-type": "text/plain" } })
    expect(await lambda(response(), "2.0")).toMatchObject({ body, isBase64Encoded: binary })
    expect(await edge(response())).toMatchObject({ body, bodyEncoding: binary ? "base64" : "text" })
    const answer = await stormkit({ fetch: async () => response() }).handler({})
    expect(answer.body).toBe(binary ? undefined : body)
    expect(answer.buffer).toBe(binary ? body : undefined)
  })
}

test("a JSON media type with parameters stays text", () => {
  const headers = new Headers({ "content-type": "application/problem+JSON; charset=utf-8" })
  expect(wireBody(headers, new Uint8Array([123, 125]))).toEqual({ body: "{}", bodyEncoding: "text" })
})

test("a filename ending in +json does not turn a binary body into text", () => {
  const headers = new Headers({ "content-type": 'application/octet-stream; name="note+json"' })
  expect(wireBody(headers, new Uint8Array([65, 66]))).toEqual({ body: "QUI=", bodyEncoding: "base64" })
})
