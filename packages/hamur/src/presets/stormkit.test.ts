import { expect, test } from "bun:test"
import { createEvent } from "../server/event.ts"
import { accepts } from "../server/request-guards.ts"
import { toRequest } from "./aws-lambda.ts"
import stormkit, { type StormkitEvent } from "./stormkit.ts"

async function seen(headers: StormkitEvent["headers"]) {
  const { handler } = stormkit({
    async fetch(request) {
      return Response.json({
        encoding: request.headers.get("accept-encoding"),
        choice: accepts(createEvent(request), "encoding", ["gzip", "identity"]),
        values: request.headers.get("x-list"),
      })
    },
  })
  const result = await handler({ headers })
  return JSON.parse(result.body!)
}

test("missing and undefined fields stay absent and arrays keep their order", async () => {
  expect(await seen({})).toEqual({ encoding: null, choice: "gzip", values: null })
  expect(await seen({ "accept-encoding": undefined, "x-list": ["a", "b"] })).toEqual({
    encoding: null,
    choice: "gzip",
    values: "a, b",
  })
  expect(await seen({ "accept-encoding": "gzip" })).toEqual({ encoding: "gzip", choice: "gzip", values: null })
})

test("an empty Accept-Encoding requests identity", async () => {
  const headers = { "accept-encoding": "" }
  expect(toRequest({ version: "2.0", headers }).request.headers.get("accept-encoding")).toBe("")
  expect(await seen(headers)).toEqual({ encoding: "", choice: "identity", values: null })
})

test("empty array members are appended like other header values", async () => {
  const list = ["a", "", "b"]
  const headers = new Headers()
  for (const value of list) headers.append("x-list", value)
  expect((await seen({ "x-list": list })).values).toBe(headers.get("x-list"))
})
