import { describe, expect, test } from "bun:test"
import { createLRU } from "./cache.ts"

describe("createLRU", () => {
  test("drops the oldest entry when full", () => {
    const lru = createLRU<string, number>(2)
    lru.set("a", 1)
    lru.set("b", 2)
    lru.set("c", 3)
    expect(lru.get("a")).toBeUndefined()
    expect([lru.get("b"), lru.get("c")]).toEqual([2, 3])
    expect(lru.size).toBe(2)
  })

  test("a hit moves the entry to the end", () => {
    const lru = createLRU<string, number>(2)
    lru.set("a", 1)
    lru.set("b", 2)
    lru.get("a")
    lru.set("c", 3)
    expect(lru.get("b")).toBeUndefined()
    expect(lru.get("a")).toBe(1)
  })

  test("setting a key again replaces it and refreshes it", () => {
    const lru = createLRU<string, number>(2)
    lru.set("a", 1)
    lru.set("b", 2)
    lru.set("a", 10)
    lru.set("c", 3)
    expect(lru.get("a")).toBe(10)
    expect(lru.get("b")).toBeUndefined()
  })

  test("max 0 stores nothing", () => {
    const lru = createLRU<string, number>(0)
    lru.set("a", 1)
    expect(lru.get("a")).toBeUndefined()
    expect(lru.size).toBe(0)
  })

  test("the weight is that of the entries it holds, after a replace, a delete, an eviction and a clear", () => {
    const lru = createLRU<string, number>(2, 100)
    lru.set("a", 1, 10)
    lru.set("b", 2, 20)
    expect(lru.weight).toBe(30)
    lru.set("a", 3, 15)
    expect(lru.weight).toBe(35)
    lru.set("c", 4, 40)
    expect([lru.get("b"), lru.size, lru.weight]).toEqual([undefined, 2, 55])
    lru.delete("a")
    lru.delete("a")
    expect(lru.weight).toBe(40)
    lru.clear()
    expect([lru.size, lru.weight]).toEqual([0, 0])
    lru.set("a", 1, 100)
    expect([lru.get("a"), lru.weight]).toEqual([1, 100])
  })

  test("drops the oldest entries until the weight fits", () => {
    const lru = createLRU<string, number>(10, 100)
    for (const key of ["a", "b", "c"]) lru.set(key, 1, 30)
    lru.get("a")
    lru.set("d", 1, 60)
    expect(["a", "b", "c", "d"].map((key) => lru.get(key))).toEqual([1, undefined, undefined, 1])
    expect(lru.weight).toBe(90)
  })

  test("an entry heavier than the limit is not stored, leaves the others and removes the one it replaces", () => {
    const lru = createLRU<string, number>(10, 100)
    lru.set("a", 1, 30)
    lru.set("b", 1, 30)
    lru.set("b", 2, 101)
    expect([lru.get("a"), lru.get("b"), lru.size, lru.weight]).toEqual([1, undefined, 1, 30])
  })

  test("grow adds to an entry and drops the oldest, or the entry itself when it alone is too heavy", () => {
    const lru = createLRU<string, object>(10, 100)
    const [a, b, c] = [{}, {}, {}]
    lru.set("a", a, 30)
    lru.set("b", b, 30)
    lru.set("c", c, 30)
    lru.grow("c", c, 20)
    expect([lru.get("a"), lru.get("b"), lru.get("c"), lru.weight]).toEqual([undefined, b, c, 80])
    lru.grow("c", c, 51)
    expect([lru.get("b"), lru.get("c"), lru.weight]).toEqual([b, undefined, 30])
  })

  test("grow ignores a value the cache no longer holds", () => {
    const lru = createLRU<string, object>(10, 100)
    const [old, current] = [{}, {}]
    lru.set("a", old, 10)
    lru.set("a", current, 10)
    lru.grow("a", old, 50)
    lru.grow("b", old, 50)
    expect(lru.weight).toBe(10)
  })

  test("delete and clear", () => {
    const lru = createLRU<string, number>(3)
    lru.set("a", 1)
    lru.set("b", 2)
    expect(lru.delete("a")).toBe(true)
    expect(lru.delete("a")).toBe(false)
    lru.clear()
    expect(lru.size).toBe(0)
  })
})
