import { afterEach, beforeEach, describe, expect, mock, setSystemTime, spyOn, test } from "bun:test"
import { mountStorage, unmountStorage, useStorage } from "hamur/server"
import { unsealFor } from "hamur/server/internal"
import { fakeRedis } from "../../../../tests/utils/fake-redis.ts"
import { createEvent } from "../../../hamur/src/server/event.ts"
import { memoryDriver } from "../../../hamur/src/server/storage/drivers/memory.ts"
import { redisDriver } from "../../../hamur/src/server/storage/drivers/redis.ts"
import { sqliteDriver } from "../../../hamur/src/server/storage/drivers/sqlite.ts"
import { createTenantResolver, resolveRequestTenant } from "../../../hamur/src/server/tenant-source.ts"
import { resolveSite, siteBase } from "../../../hamur/src/shared/site.ts"
import { event, mockAuthTemplates } from "../../test/oauth.ts"
import { SINGLE_USE_NAMES } from "../single-use.ts"

mockAuthTemplates()
mock.module("#hamur/auth/single-use", () => ({ singleUse: { preset: "bun" } }))
const { consumeAuthCode, createAuthCode } = await import("./code.ts")
const { consumeAuthToken, createAuthToken } = await import("./token.ts")

const purpose = "magic-link"
const data = { email: "ada@example.com", next: "/account" }
const options = { purpose, data }
const invalid = { status: 400, message: "Invalid or expired code" }
const at = event("/")
type Answer = { id: string; code: string }
const consume = (answer: Answer) => consumeAuthCode(at, { ...answer, purpose })
const wrong = (answer: Answer) => ({ ...answer, code: answer.code === "000000" ? "000001" : "000000" })

afterEach(async () => {
  setSystemTime()
  await unmountStorage("session")
})

for (const name of ["createAuthCode", "consumeAuthCode"] as const) {
  test(`${name} checks purpose before the mount and the mount before accepting input`, async () => {
    expect(SINGLE_USE_NAMES).toContain(name)
    const call = (purpose: string) =>
      name === "createAuthCode"
        ? createAuthCode(at, { purpose, data })
        : consumeAuthCode(at, { purpose, id: "", code: "" })
    await unmountStorage("session")
    for (const bad of ["", "a b", "a\n", "é", "x".repeat(112)])
      await expect(call(bad)).rejects.toMatchObject({
        code: "HAMUR_E5110",
        text: `${name} purpose must be 1 to 111 visible ASCII characters (got ${JSON.stringify(bad)})`,
      })
    await expect(call(purpose)).rejects.toMatchObject({
      code: "HAMUR_E5122",
      text: `@hamur/auth: ${name} needs the session storage mount for single-use codes; set storage.session`,
    })
    mountStorage("session", memoryDriver({ max: 1 }))
    await expect(call(purpose)).rejects.toMatchObject({ code: "HAMUR_E5103" })
  })
}

describe("emailed codes", () => {
  beforeEach(() => {
    mountStorage("session", memoryDriver())
  })

  test("invalid limits write nothing", async () => {
    for (const ttl of [0, -1, 1.5])
      await expect(createAuthCode(at, { ...options, ttl })).rejects.toMatchObject({
        code: "HAMUR_E5110",
        text: `createAuthCode ttl must be a positive integer of seconds (got ${ttl})`,
      })
    for (const tries of [0, 1.5, 11])
      await expect(createAuthCode(at, { ...options, tries })).rejects.toMatchObject({
        code: "HAMUR_E5110",
        text: `createAuthCode tries must be an integer from 1 to 10 (got ${tries})`,
      })
    expect(await useStorage("session").getKeys()).toEqual([])
  })

  test("a draw outside the last complete million is repeated and leading zeros survive", async () => {
    const draws = [4_294_000_000, 4_294_967_295, 42, 1_123_456, 123_456]
    const random = crypto.getRandomValues.bind(crypto)
    const stub = spyOn(crypto, "getRandomValues").mockImplementation(<T extends ArrayBufferView>(bytes: T) => {
      if (!(bytes instanceof Uint32Array)) return random(bytes)
      bytes[0] = draws.shift()!
      return bytes
    })
    try {
      expect((await createAuthCode(at, options)).code).toBe("000042")
      for (const code of ["123 456", "123-456"]) {
        const answer = await createAuthCode(at, options)
        expect(answer.code).toBe("123456")
        expect(await consume({ ...answer, code })).toEqual(data)
      }
    } finally {
      stub.mockRestore()
    }
  })

  test("the seal holds the record and only an expiring count reaches storage", async () => {
    const start = Date.now()
    setSystemTime(new Date(start))
    const answer = await createAuthCode(at, options)
    const record = await unsealFor<{ id: string; code: string; data: typeof data; tries: number; ttl: number }>(
      answer.id,
      { purpose: "hamur-auth-code:magic-link" },
    )
    expect(record).toEqual({ id: expect.any(String), code: answer.code, data, tries: 5, ttl: 900 })
    expect(record).not.toHaveProperty("tenant")
    expect(record!.id).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
    const key = `auth-code:${record!.id}`
    const store = useStorage("session")
    for (const n of [0, 1]) {
      if (n) {
        setSystemTime(new Date(start + 1000))
        await expect(consume(wrong(answer))).rejects.toMatchObject(invalid)
      }
      expect(await store.getKeys()).toEqual([key])
      expect(await store.getItem(key)).toBe(2 ** 40 + n)
      expect((await store.getMeta(key)).expires).toBe(start + 900_000)
    }
  })

  test("only a six-digit guess on the right seal and purpose spends a try", async () => {
    const answer = await createAuthCode(at, { ...options, tries: 1 })
    const { id, code } = answer
    const token = await createAuthToken(at, options)
    for (const input of [
      { id: 1 },
      { id: "" },
      { id: id.slice(0, -1) + (id.endsWith("A") ? "B" : "A") },
      { id: token },
      { code: Number(code) },
      { code: "12345" },
      { code: "1234567" },
      { code: "123\t456" },
      { code: "12345a" },
      { purpose: "other" },
    ])
      await expect(
        consumeAuthCode(at, { id, code, purpose, ...input } as typeof answer & { purpose: string }),
      ).rejects.toMatchObject(invalid)
    await expect(consumeAuthToken(at, id, purpose)).rejects.toMatchObject({
      status: 400,
      message: "Token expired or already used",
    })
    expect(await consume(answer)).toEqual(data)
    await expect(consume(answer)).rejects.toMatchObject(invalid)
  })

  test("each code expires on its own clock and another request leaves it usable", async () => {
    const start = Date.now()
    setSystemTime(new Date(start))
    const first = await createAuthCode(at, options)
    const short = await createAuthCode(at, { ...options, ttl: 30 })
    const last = await createAuthCode(at, options)
    setSystemTime(new Date(start + 30_000))
    await expect(consume(short)).rejects.toMatchObject(invalid)
    setSystemTime(new Date(start + 899_000))
    expect(await consume(first)).toEqual(data)
    setSystemTime(new Date(start + 900_000))
    await expect(consume(last)).rejects.toMatchObject(invalid)
  })

  test("a tenant and the base site cannot spend another tenant's last try", async () => {
    const resolver = createTenantResolver({
      site: resolveSite(siteBase({ url: "https://base.test" }, "production"), {}, "bun"),
      tenants: new Map(),
      source: {
        async lookup(host) {
          return { id: host[0]!, hosts: [host], url: `https://${host}` }
        },
      },
      baseHosts: () => ["base.test"],
      warn: () => {},
      error: () => {},
    })
    async function site(host: string) {
      const request = createEvent(new Request(`https://${host}/`))
      await resolveRequestTenant(resolver, request)
      return request
    }
    const a = await site("a.test")
    const answer = await createAuthCode(a, { ...options, tries: 1 })
    for (const host of ["b.test", "base.test"])
      await expect(consumeAuthCode(await site(host), { purpose, ...answer })).rejects.toMatchObject(invalid)
    expect(await consumeAuthCode(a, { purpose, ...answer })).toEqual(data)
  })

  for (const when of ["before the try", "before the spend"]) {
    test(`losing the count ${when} closes the code permanently`, async () => {
      const answer = await createAuthCode(at, options)
      const store = useStorage("session")
      const [key] = await store.getKeys()
      const increment = store.increment
      if (when === "before the try") await store.removeItem(key!)
      else
        store.increment = async (key, by, options) => {
          const count = await increment(key, by, options)
          store.increment = increment
          await store.removeItem(key)
          return count
        }
      for (let i = 0; i <= 20; i++) await expect(consume(answer)).rejects.toMatchObject(invalid)
    })
  }
})

for (const driver of ["memory", "sqlite", "redis"]) {
  describe(driver, () => {
    let redis: ReturnType<typeof fakeRedis> | undefined
    beforeEach(() => {
      if (driver === "redis") redis = fakeRedis()
      mountStorage(
        "session",
        redis
          ? redisDriver({ url: redis.url })
          : driver === "sqlite"
            ? sqliteDriver({ path: ":memory:" })
            : memoryDriver(),
      )
    })
    afterEach(() => redis?.stop())

    test("the third try can win and the fourth cannot", async () => {
      for (const guesses of [2, 3, 20]) {
        const answer = await createAuthCode(at, { ...options, tries: 3 })
        await Promise.all(
          Array.from({ length: guesses }, () => expect(consume(wrong(answer))).rejects.toMatchObject(invalid)),
        )
        if (guesses === 2) expect(await consume(answer)).toEqual(data)
        else await expect(consume(answer)).rejects.toMatchObject(invalid)
      }
    })

    test("twenty simultaneous correct answers give one success", async () => {
      const answer = await createAuthCode(at, { ...options, tries: 10 })
      const results = await Promise.allSettled(Array.from({ length: 20 }, () => consume(answer)))
      expect(results.filter((result) => result.status === "fulfilled")).toEqual([{ status: "fulfilled", value: data }])
      for (const result of results) if (result.status === "rejected") expect(result.reason).toMatchObject(invalid)
    })
  })
}
