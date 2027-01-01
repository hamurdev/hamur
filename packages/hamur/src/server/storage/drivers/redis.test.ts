import { createServer, connect, type AddressInfo, type Socket } from "node:net"
import { fakeRedis } from "../../../../../../tests/utils/fake-redis.ts"
import { stringify } from "../../../shared/serialize.ts"
import { defineCachedFunction, revalidateTag } from "../../cache.ts"
import { mountStorage, unmountStorage, useStorage } from "../index.ts"
import { redisDriver } from "./redis.ts"
import { expect, test } from "bun:test"

test("a redis mount that asks for Workers sockets where there are none is refused with its code", async () => {
  const driver = JSON.stringify(new URL("./redis.ts", import.meta.url).href)
  const script = `import { redisDriver } from ${driver}
try { await redisDriver({ url: "redis://127.0.0.1:1" }, "cloudflare").getItem("a") } catch (error) { console.log(error.message) }`
  const run = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe", stderr: "pipe" })
  const [out] = await Promise.all([new Response(run.stdout).text(), run.exited])
  expect(out).toContain("HAMUR_E2176 The redis storage driver found no cloudflare:sockets")
})

/** A TCP server in front of `target` that accepts connections and, while `silent`, keeps what it gets. */
async function silenced(target: string) {
  const state = { silent: false }
  const held: Array<() => void> = []
  const sockets = new Set<Socket>()
  const server = createServer((client) => {
    const upstream = connect(Number(new URL(target).port), "127.0.0.1")
    for (const socket of [client, upstream]) {
      sockets.add(socket)
      socket.on("error", () => {})
    }
    client.on("data", (chunk) => {
      const send = () => void upstream.write(chunk)
      if (state.silent) held.push(send)
      else send()
    })
    upstream.on("data", (chunk) => client.write(chunk))
    client.on("close", () => upstream.destroy())
  })
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready))
  return {
    url: `redis://127.0.0.1:${(server.address() as AddressInfo).port}`,
    state,
    answer() {
      state.silent = false
      for (const send of held.splice(0)) send()
    },
    stop() {
      for (const socket of sockets) socket.destroy()
      server.close()
    },
  }
}

for (const client of ["bun", "node"] as const) {
  test(`a cache over a silent redis waits once, then goes on without it (${client} client)`, async () => {
    const redis = fakeRedis()
    const proxy = await silenced(redis.url)
    const base = `silent-redis-${client}`
    mountStorage(base, redisDriver({ url: proxy.url }, client))
    mountStorage("cache:tags", redisDriver({ url: proxy.url }, client))
    try {
      let runs = 0
      const read = defineCachedFunction(async (name: string) => `${name} ${++runs}`, {
        maxAge: 60,
        base,
        tags: ["posts"],
      })
      expect(await read("a")).toBe("a 1")
      expect(await read("a")).toBe("a 1")
      proxy.state.silent = true
      let waited = false
      const timer = setTimeout(() => (waited = true), 2_900)
      expect(await Promise.all([read("a"), read("b"), read("c")])).toEqual(["a 2", "b 3", "c 4"])
      expect(waited).toBe(true)
      clearTimeout(timer)

      const other = useStorage(base).getItem("other")
      const revalidated = revalidateTag("posts")
      const asked: string[] = []
      await Promise.race([
        other.then(() => asked.push("storage")),
        revalidated.then(() => asked.push("revalidateTag")),
        read("a").then((value) => asked.push(value)),
      ])
      expect(asked).toEqual(["a 5"])
      proxy.answer()
      expect(await other).toBeUndefined()
      await revalidated
      expect(redis.commands.filter((command) => command === "EVAL").length).toBeGreaterThan(0)
    } finally {
      await unmountStorage(base)
      await unmountStorage("cache:tags")
      proxy.stop()
      redis.stop()
    }
  }, 20_000)

  test(`an answer that came while the process was blocked past the deadline is used (${client} client)`, async () => {
    const entry = stringify({ value: "stored", mtime: Date.now() }, "entry")
    const script = `
const entry = ${JSON.stringify(entry)}
const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data(socket, chunk) {
  const text = chunk.toString("latin1")
  if (text.includes("HELLO")) socket.write("%1\\r\\n$5\\r\\nproto\\r\\n:3\\r\\n")
  if (text.includes("GET")) setTimeout(() => socket.write("$" + entry.length + "\\r\\n" + entry + "\\r\\n"), 300)
} } })
console.log(server.port)`
    const server = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe", stderr: "inherit" })
    const base = `blocked-redis-${client}`
    try {
      const { value } = await server.stdout.getReader().read()
      const port = Number(new TextDecoder().decode(value))
      mountStorage(base, redisDriver({ url: `redis://127.0.0.1:${port}` }, client))
      const read = defineCachedFunction(async () => "made", { maxAge: 60, base })
      const answer = read()
      await Bun.sleep(100)
      Bun.sleepSync(4_000)
      expect(await answer).toBe("stored")
    } finally {
      await unmountStorage(base)
      server.kill()
      await server.exited
    }
  }, 20_000)
}
