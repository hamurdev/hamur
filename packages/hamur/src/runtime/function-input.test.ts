import { createEvent } from "../server/event.ts"
import { readFunctionInput } from "./function.ts"
import { expect, test } from "bun:test"
import { markSettled } from "../shared/deferred.ts"
import { MAX_INPUT_DEPTH, MAX_INPUT_REPEATS, parse, stringify } from "../shared/serialize.ts"
import { boundInput, decodeSendContext } from "./function-input.ts"

const BOUNDED = { reducers: new Map(), revivers: new Map(), guard: boundInput }
const nested = (levels: number, leaf: unknown = 0): unknown => {
  let value = leaf
  for (let i = 0; i < levels; i++) value = [value]
  return value
}

test("a bounded parse reads a value as deep as MAX_INPUT_DEPTH and refuses one level more; an unbounded one reads both", () => {
  const within = stringify(nested(MAX_INPUT_DEPTH))
  const past = stringify(nested(MAX_INPUT_DEPTH + 1))
  expect(parse(within, undefined, BOUNDED)).toEqual(nested(MAX_INPUT_DEPTH))
  expect(() => parse(past, undefined, BOUNDED)).toThrow(`Serializer value nested deeper than ${MAX_INPUT_DEPTH}`)
  expect(() => parse(stringify(nested(10_000)), undefined, BOUNDED)).toThrow(TypeError)
  expect(parse(past)).toEqual(nested(MAX_INPUT_DEPTH + 1))
})

test("a reference counts the depth of the value it repeats where it stands", () => {
  const deep = nested(MAX_INPUT_DEPTH - 2)
  expect(() => parse(stringify([deep, [[deep]]]), undefined, BOUNDED)).toThrow(
    `Serializer value nested deeper than ${MAX_INPUT_DEPTH}`,
  )
  expect(parse(stringify([deep, deep]), undefined, BOUNDED)).toEqual([deep, deep])
  const settled = Promise.resolve(nested(MAX_INPUT_DEPTH - 1))
  markSettled(settled, { status: "fulfilled", value: nested(MAX_INPUT_DEPTH - 1) })
  const text = stringify({ settled }, "data", undefined, undefined, undefined, { ids: new Map([[settled, 0]]) })
  expect(() => parse(text, undefined, BOUNDED)).toThrow(`Serializer value nested deeper than ${MAX_INPUT_DEPTH}`)
})

test("a bounded parse refuses a reference to a value still being read; an unbounded one keeps the cycle", () => {
  const cyclic: Record<string, unknown> = { name: "a" }
  cyclic.self = cyclic
  const text = stringify(cyclic)
  expect(() => parse(text, undefined, BOUNDED)).toThrow("Serializer reference 0 names a value still being read")
  const back = parse(text) as Record<string, unknown>
  expect(back.self).toBe(back)
  expect(() => parse('["$P","Point",{"a":["$R",0]}]', undefined, BOUNDED)).toThrow(
    "Serializer reference 0 names a value still being read",
  )
})

test("a bounded parse refuses references that add more than MAX_INPUT_REPEATS values walked as a tree", () => {
  const doubled = (levels: number) => {
    let value: unknown = [1]
    for (let i = 0; i < levels; i++) value = [value, value]
    return stringify(value)
  }
  expect(parse(doubled(14), undefined, BOUNDED)).toBeArray()
  expect(() => parse(doubled(16), undefined, BOUNDED)).toThrow(
    `Serializer references repeat more than ${MAX_INPUT_REPEATS} values`,
  )
  const small = doubled(30)
  expect(small.length).toBeLessThan(1000)
  expect(() => parse(small, undefined, BOUNDED)).toThrow(
    `Serializer references repeat more than ${MAX_INPUT_REPEATS} values`,
  )
  expect(parse(small)).toBeArray()
})

test("decodeSendContext reads an object within the bounds and refuses a cycle or a value deeper than MAX_INPUT_DEPTH", () => {
  const encode = (text: string) => btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
  expect(decodeSendContext(encode('{"a":1}'))).toEqual({ a: 1 })
  expect(decodeSendContext(encode('{"a":{"b":["$R",0]}}'))).toBeUndefined()
  expect(
    decodeSendContext(encode(`{"a":${"[".repeat(MAX_INPUT_DEPTH)}0${"]".repeat(MAX_INPUT_DEPTH)}}`)),
  ).toBeUndefined()
})

test("a function POST accepts parameterized JSON but refuses a JSON suffix before reading", async () => {
  const post = (type: string) =>
    createEvent(
      new Request("http://localhost", {
        method: "POST",
        headers: { "content-type": type },
        body: stringify("value"),
      }),
    )
  expect(await readFunctionInput(post("Application/JSON ; charset=UTF-8"), 100)).toBe("value")
  const other = post("application/problem+json")
  await expect(readFunctionInput(other, 100)).rejects.toMatchObject({ status: 415 })
  expect(other.response.headers.get("accept-post")).toBe("application/json, multipart/form-data")
  expect(other.request.bodyUsed).toBe(false)
})

test("a form option supplied by a getter still limits each uploaded file", async () => {
  class Limits {
    get maxFileSize() {
      return 2
    }
  }
  const body = new FormData()
  body.append("a", new File(["abc"], "a.txt"))
  const event = createEvent(
    new Request("http://localhost/upload", { method: "POST", headers: { "x-hamur-input": "form-data" }, body }),
  )
  await expect(readFunctionInput(event, 4096, new Limits())).rejects.toMatchObject({
    status: 413,
    message: 'File "a" is larger than 2 bytes',
  })
})
