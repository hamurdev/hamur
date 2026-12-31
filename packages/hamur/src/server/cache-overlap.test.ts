import { afterEach, expect, test } from "bun:test"
import { fakeWorkerd } from "../../../../tests/utils/workerd-requests.ts"
import { applyCacheInvalidation, createCache } from "./cache.ts"
import { clearSubscriptionGap, expireMemoryCaches } from "./cache-generation.ts"
import { LiveSet } from "./in-flight.ts"
import { memoryDriver } from "./storage/drivers/memory.ts"
import { defaultStorage, mountStorage, unmountStorage, useStorage } from "./storage/index.ts"

function gate() {
  const reached = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  return {
    reached: reached.promise,
    release: resume.resolve,
    pause: () => {
      reached.resolve()
      return resume.promise
    },
  }
}

const base = ["overlap-fast", "overlap-slow"]
afterEach(async () => {
  for (const name of base) await unmountStorage(name)
})

function tier(name: string) {
  const driver = memoryDriver()
  const { getItem, setItem, removeItem, clear } = driver
  const reads: Array<ReturnType<typeof gate>> = []
  const writes: Array<ReturnType<typeof gate>> = []
  const removals: Array<ReturnType<typeof gate>> = []
  function hold(queue: typeof reads) {
    const next = gate()
    queue.push(next)
    return next
  }
  driver.getItem = async (key) => {
    const bytes = await getItem(key)
    if (!key.endsWith("$")) await reads.shift()?.pause()
    return bytes
  }
  driver.setItem = async (key, value, expires) => {
    if (!key.endsWith("$")) await writes.shift()?.pause()
    await setItem(key, value, expires)
  }
  driver.removeItem = async (key) => {
    if (!key.endsWith("$")) await removals.shift()?.pause()
    await removeItem(key)
  }
  driver.clear = async (prefix) => {
    await removals.shift()?.pause()
    await clear(prefix)
  }
  return {
    driver,
    storage: mountStorage(name, driver),
    read: () => hold(reads),
    write: () => hold(writes),
    remove: () => hold(removals),
  }
}

let nextId = 0
async function setup(prefix = false) {
  const fast = tier(base[0]!)
  const slow = tier(base[1]!)
  const cache = createCache(
    prefix ? "handlers" : "functions",
    function overlap() {},
    { base, integrity: String(++nextId), maxAge: 60, swr: false, staleIfError: 600 },
    (value): value is number => typeof value === "number",
  )
  const parts = prefix ? ["a", "variant"] : ["a"]
  const key = await cache.key(parts)
  const entry = { value: 1, mtime: Date.now() }
  const both = [fast.storage, slow.storage]
  const put = async (value: typeof entry & { expired?: boolean } = entry) => {
    for (const storage of both) await storage.setItem(key, value)
  }
  const values = () => Promise.all(both.map((s) => s.getItem(key)))
  const waits: Promise<unknown>[] = []
  const errors: unknown[] = []
  const get = (produce = async () => 2, store = true, seed?: () => Promise<typeof entry>) =>
    cache.get(
      parts,
      produce,
      (promise) => void waits.push(promise),
      (error) => void errors.push(error),
      () => (store ? "store" : "own"),
      undefined,
      undefined,
      [],
      undefined,
      seed,
    )
  const expire = () => cache.expire(["a"], prefix)
  const remove = (name = "a") => (prefix ? cache.clear([name]) : cache.remove([name]))
  const peer = () => applyCacheInvalidation("expire", [key.split(":").slice(0, 3).join(":"), ["a"], prefix])
  return { fast, slow, cache, key, entry, put, values, waits, errors, get, expire, remove, peer }
}

for (const prefix of [false, true]) {
  const kind = prefix ? "prefix clear" : "exact remove"
  for (const start of ["before", "during"] as const) {
    test(`${kind} starting ${start} the expiry read wins even if it finishes before the read returns`, async () => {
      const { cache, put, slow, expire, remove, values } = await setup(prefix)
      await put()
      const deletion = slow.remove()
      const snapshot = slow.read()
      const early = start === "before" ? remove() : undefined
      if (early) await deletion.reached
      const rewrite = expire()
      await snapshot.reached
      const pending = early ?? remove()
      await deletion.reached
      deletion.release()
      await pending
      const running = cache.trackedChanges()
      snapshot.release()
      await rewrite
      expect(running).toBe(1)
      expect(await values()).toEqual([undefined, undefined])
      expect(cache.trackedChanges()).toBe(0)
    })
  }

  test(`${kind} after expiry starts writing waits for the rewrite`, async () => {
    const { cache, put, slow, expire, remove, values } = await setup(prefix)
    await put()
    const write = slow.write()
    const rewrite = expire()
    await write.reached
    const pending = remove()
    while (cache.trackedChanges() < 2) await Bun.sleep(0)
    write.release()
    await Promise.all([rewrite, pending])
    expect(await values()).toEqual([undefined, undefined])
    expect(cache.trackedChanges()).toBe(0)
  })

  test(`unrelated ${kind} and fill leave only the paused expiry tracked`, async () => {
    const { cache, put, entry, slow, expire, remove, values } = await setup(prefix)
    await put()
    const read = slow.read()
    const rewrite = expire()
    await read.reached
    await remove("b")
    expect(
      await cache.get(
        ["c"],
        async () => 3,
        () => {},
        () => {},
      ),
    ).toBe(3)
    expect(cache.trackedChanges()).toBe(1)
    read.release()
    await rewrite
    const expired = { ...entry, expired: true }
    expect(await values()).toEqual([expired, expired])
    expect(cache.trackedChanges()).toBe(0)
  })

  test(`two expiries keep matching fills detached until the last one ends (${kind})`, async () => {
    const { cache, put, entry, slow, get, expire, values } = await setup(prefix)
    await put({ ...entry, expired: true })
    const a = slow.read()
    const first = expire()
    await a.reached
    const b = slow.read()
    const second = expire()
    await b.reached
    a.release()
    await first
    expect(cache.trackedChanges()).toBe(1)
    expect(await get()).toBe(2)
    b.release()
    await second
    const expired = { ...entry, expired: true }
    expect(await values()).toEqual([expired, expired])
    expect(await get()).toBe(2)
    expect(await values()).toMatchObject([{ value: 2 }, { value: 2 }])
    expect(cache.trackedChanges()).toBe(0)
  })
}

for (const operation of ["expire", "remove"] as const) {
  test(`${operation} waits for a fill writing to a slower tier`, async () => {
    const { cache, slow, get, expire, remove, values } = await setup()
    const write = slow.write()
    const fill = get()
    await write.reached
    const pending = operation === "expire" ? expire() : remove()
    while (cache.trackedChanges() < 2) await Bun.sleep(0)
    write.release()
    expect(await fill).toBe(2)
    await pending
    if (operation === "expire")
      expect(await values()).toMatchObject([
        { value: 2, expired: true },
        { value: 2, expired: true },
      ])
    else expect(await values()).toEqual([undefined, undefined])
    expect(cache.trackedChanges()).toBe(0)
  })
}

for (const operation of ["write", "evict", "peer"] as const) {
  test(`${operation} during a slow hit prevents promotion of the snapshot`, async () => {
    const { cache, key, slow, entry, get, waits, peer, values } = await setup()
    await slow.storage.setItem(key, entry)
    const snapshot = slow.read()
    const hit = get()
    await snapshot.reached
    if (operation === "peer") await peer()
    else {
      await slow.storage.setItem(key, { ...entry, expired: true })
      expect(await get(async () => 3, operation === "write")).toBe(3)
    }
    snapshot.release()
    expect(await hit).toBe(1)
    await Promise.all(waits)
    if (operation === "peer") expect(await values()).toEqual([undefined, entry])
    else if (operation === "evict") expect(await values()).toEqual([undefined, undefined])
    else expect(await values()).toMatchObject([{ value: 3 }, { value: 3 }])
    expect(cache.trackedChanges()).toBe(0)
  })
}

test("peer recovery during expiry leaves its rewrite intact and detaches the new fill", async () => {
  const { cache, put, slow, entry, get, expire, peer, values } = await setup()
  await put()
  const snapshot = slow.read()
  const first = expire()
  await snapshot.reached
  await peer()
  expect(await get()).toBe(2)
  expect(cache.trackedChanges()).toBe(1)
  snapshot.release()
  await first
  const expired = { ...entry, expired: true }
  expect(await values()).toEqual([expired, expired])
  expect(cache.trackedChanges()).toBe(0)
})

test("an expiry read of an absent key alone does not register it for peer messages", async () => {
  const { cache, slow, entry, put, get, expire, peer, values } = await setup()
  const snapshot = slow.read()
  const first = expire()
  await snapshot.reached
  await peer()
  snapshot.release()
  await first
  await put()
  expect(await get()).toBe(1)
  expect(await values()).toEqual([entry, entry])
  expect(cache.trackedChanges()).toBe(0)
})

test("a removal already open at a rescue read leaves the producer error to the caller", async () => {
  const { cache, put, entry, fast, get, remove, values } = await setup()
  await put({ ...entry, expired: true })
  const deletion = fast.remove()
  const pending = remove()
  await deletion.reached
  const fill = gate()
  const failure = new Error("failed fill")
  const answer = get(async () => {
    await fill.pause()
    throw failure
  })
  await fill.reached
  deletion.release()
  await pending
  fill.release()
  await expect(answer).rejects.toBe(failure)
  expect(await values()).toEqual([undefined, undefined])
  expect(cache.trackedChanges()).toBe(0)
})

test("a different request can clear another key while expiry writes", async () => {
  const { cache, put, entry, slow, expire, remove, values } = await setup(true)
  await put()
  const workers = fakeWorkerd()
  const write = slow.write()
  try {
    const rewrite = workers.request().run(expire)
    await write.reached
    await workers.request().run(() => remove("b"))
    expect(cache.trackedChanges()).toBe(1)
    write.release()
    await rewrite
    const expired = { ...entry, expired: true }
    expect(await values()).toEqual([expired, expired])
    expect(cache.trackedChanges()).toBe(0)
  } finally {
    write.release()
    workers.close()
  }
})

test("expiry settles all tiers and throws the first tier's error even when it fails last", async () => {
  const { cache, fast, slow, expire } = await setup()
  const first = new Error("first tier")
  const late = gate()
  const failed = Promise.withResolvers<void>()
  fast.driver.getItem = async () => {
    await late.pause()
    throw first
  }
  slow.driver.getItem = async () => {
    failed.resolve()
    throw new Error("second tier")
  }
  const rewrite = expire()
  await failed.promise
  await late.reached
  late.release()
  await expect(rewrite).rejects.toBe(first)
  expect(cache.trackedChanges()).toBe(0)
})

test("after a prefix expiry rejects, a pending sibling cannot restore a cleared entry", async () => {
  const { cache, put, slow, fast, expire, entry, remove, values, get: lookup } = await setup(true)
  await put()
  const bad = await cache.key(["a", "bad"])
  await slow.storage.setItem(bad, entry)
  const read = slow.read()
  const failure = new Error("variant failed")
  const get = slow.driver.getItem
  slow.driver.getItem = async (key) => {
    if (key === bad) throw failure
    return get(key)
  }
  const rewrite = expire()
  await read.reached
  await expect(rewrite).rejects.toBe(failure)
  const hit = fast.read()
  const reading = lookup(async () => 4)
  await hit.reached
  await remove()
  expect(cache.trackedChanges()).toBe(0)
  expect(await values()).toEqual([undefined, undefined])
  const writes: string[] = []
  for (const { driver } of [fast, slow]) {
    const set = driver.setItem
    driver.setItem = async (key, value, expires) => {
      writes.push(key)
      await set(key, value, expires)
    }
  }
  read.release()
  // Let the released in-memory read and any write it starts drain before the next fill.
  await Bun.sleep(0)
  const lateWrites = writes.slice()
  const afterClear = await values()
  hit.release()
  expect(await reading).toBe(4)
  expect(lateWrites).toEqual([])
  expect(afterClear).toEqual([undefined, undefined])
  expect(cache.trackedChanges()).toBe(0)
})

test("a worker's fill eviction does not count as an explicit remove during expiry", async () => {
  const { cache, put, entry, slow, expire, get, values } = await setup()
  const expired = { ...entry, expired: true }
  await put(expired)
  const workers = fakeWorkerd()
  const deletion = slow.remove()
  try {
    const evict = workers.request().run(() => get(async () => 3, false))
    await deletion.reached
    const read = slow.read()
    const rewrite = workers.request().run(expire)
    await read.reached
    deletion.release()
    expect(await evict).toBe(3)
    read.release()
    await rewrite
    expect(await values()).toEqual([undefined, expired])
    expect(cache.trackedChanges()).toBe(0)
  } finally {
    deletion.release()
    workers.close()
  }
})

for (const operation of ["remove", "expire", "peer"] as const) {
  test(`${operation} during a seed read forces a live fill`, async () => {
    const { cache, get, remove, expire, peer, values, entry } = await setup()
    const seed = gate()
    const answer = get(
      async () => 2,
      true,
      async () => {
        await seed.pause()
        return entry
      },
    )
    await seed.reached
    await { remove, expire, peer }[operation]()
    seed.release()
    expect(await answer).toBe(2)
    expect(await values()).toMatchObject([{ value: 2 }, { value: 2 }])
    expect(cache.trackedChanges()).toBe(0)
  })
}

for (const operation of ["write", "evict", "unrelated"] as const) {
  test(`${operation} during a worker's failed fill controls stale rescue`, async () => {
    const { cache, get, remove, put, entry, values } = await setup()
    const expired = { ...entry, expired: true }
    await put(expired)
    const workers = fakeWorkerd()
    const fill = gate()
    const failure = new Error("failed fill")
    try {
      const answer = workers.request().run(() =>
        get(async () => {
          await fill.pause()
          throw failure
        }),
      )
      await fill.reached
      if (operation === "unrelated") await workers.request().run(() => remove("b"))
      else expect(await workers.request().run(() => get(async () => 3, operation === "write"))).toBe(3)
      fill.release()
      if (operation === "unrelated") {
        expect(await answer).toBe(1)
        expect(await values()).toEqual([expired, expired])
      } else {
        await expect(answer).rejects.toBe(failure)
        if (operation === "write") expect(await values()).toMatchObject([{ value: 3 }, { value: 3 }])
        else expect(await values()).toEqual([undefined, undefined])
      }
      expect(cache.trackedChanges()).toBe(0)
    } finally {
      fill.release()
      workers.close()
    }
  })
}

test("a paused promotion checks the subscription gap again after the subscriber closes", async () => {
  const { cache, key, slow, entry, get, waits, values } = await setup()
  await slow.storage.setItem(key, entry)
  const snapshot = slow.read()
  const hit = get()
  await snapshot.reached
  expireMemoryCaches()
  try {
    await cache.get(
      ["other"],
      async () => 3,
      () => {},
      () => {},
    )
  } finally {
    clearSubscriptionGap()
    snapshot.release()
  }
  expect(await hit).toBe(1)
  await Promise.all(waits)
  expect(await values()).toEqual([entry, entry])
})

test("a paused rewrite remembers another owner's clear across garbage collection", async () => {
  const { cache, put, slow, expire, remove, values } = await setup(true)
  await put()
  const workers = fakeWorkerd()
  const snapshot = slow.read()
  try {
    const rewrite = workers.request().run(expire)
    await snapshot.reached
    const other = workers.request()
    await other.run(() => remove())
    other.end()
    await Bun.sleep(0)
    Bun.gc(true)
    snapshot.release()
    await rewrite
    expect(await values()).toEqual([undefined, undefined])
    expect(cache.trackedChanges()).toBe(0)
  } finally {
    snapshot.release()
    workers.close()
  }
})

test("doubling prefix variants at most doubles the entries visited in live sets", async () => {
  const { cache, fast, slow, entry, expire } = await setup(true)
  const visits = async (count: number) => {
    for (let i = 0; i < count; i++) {
      const key = await cache.key(["a", String(i)])
      await fast.storage.setItem(key, entry)
      await slow.storage.setItem(key, entry)
    }
    const iterate = LiveSet.prototype[Symbol.iterator]
    let visited = 0
    LiveSet.prototype[Symbol.iterator] = function* () {
      for (const item of iterate.call(this)) {
        visited++
        yield item
      }
    }
    try {
      await expire()
      return visited
    } finally {
      LiveSet.prototype[Symbol.iterator] = iterate
    }
  }
  const small = await visits(16)
  const large = await visits(32)
  expect(small).toBeGreaterThan(0)
  expect(large).toBeLessThanOrEqual(2 * small)
})

test("a tier that fails to open reports the error and lets the fill write the next tier", async () => {
  const { cache, get, slow, key, entry, waits, errors } = await setup()
  const name = base[0]!
  const failure = new Error("cannot open the fast tier")
  defaultStorage(name, () => {
    throw failure
  })
  try {
    expect(
      await get(async () => {
        await unmountStorage(name)
        return 2
      }),
    ).toBe(2)
    expect(errors).toEqual([failure])
    expect(await slow.storage.getItem(key)).toMatchObject({ value: 2 })
  } finally {
    defaultStorage(name, memoryDriver)
  }

  await slow.storage.setItem(key, entry)
  expect(await get()).toBe(1)
  await Promise.all(waits)
  expect(await useStorage(name).getItem(key)).toEqual(entry)
  expect(cache.trackedChanges()).toBe(0)
})

test("remove waits for the fast write when opening the slow tier throws", async () => {
  const { cache, get, fast, key, remove, errors } = await setup()
  const name = base[1]!
  const failure = new Error("cannot open the slow tier")
  defaultStorage(name, () => {
    throw failure
  })
  const write = fast.write()
  const fill = get(async () => {
    await unmountStorage(name)
    return 2
  })
  const result = Promise.allSettled([fill])
  await write.reached
  defaultStorage(name, memoryDriver)
  const pending = remove()
  await Bun.sleep(0)
  write.release()
  await pending
  expect(await fast.storage.getItem(key)).toBeUndefined()
  expect(await result).toEqual([{ status: "fulfilled", value: 2 }])
  expect(errors).toEqual([failure])
  expect(cache.trackedChanges()).toBe(0)
})
