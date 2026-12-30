import { expect, test } from "bun:test"
import { freezeRuntimeConfig, useRuntimeConfig } from "./config.ts"
import { createEvent } from "./event.ts"

test("useRuntimeConfig returns the config the event was created with, private keys included", () => {
  const runtimeConfig = { apiSecret: "s", public: { apiBase: "/api" } }
  const event = createEvent(new Request("http://x/"), { runtimeConfig })
  expect(useRuntimeConfig(event)).toBe(runtimeConfig)
})

test("an event without a config reads an empty public part", () => {
  expect(useRuntimeConfig(createEvent(new Request("http://x/")))).toEqual({ public: {} })
})

test("freezing runtime config preserves shared values and cycles", () => {
  const list: unknown[] = []
  const config = { a: list, b: list }
  list.push(config)
  expect(freezeRuntimeConfig(config)).toBe(config)
  expect(config.a).toBe(config.b)
  expect(config.a[0]).toBe(config)
  expect(Object.isFrozen(list)).toBe(true)
})

test("buffers and class instances below a frozen schema result stay mutable", () => {
  class Counter {
    value = 0
  }
  const counter = new Counter()
  const buffer = Buffer.from([1])
  freezeRuntimeConfig({ result: Object.freeze({ items: [buffer, counter] }) })
  expect(Object.isFrozen(buffer)).toBe(false)
  expect(++counter.value).toBe(1)
})
