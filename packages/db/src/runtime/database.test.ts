import { expect, test } from "bun:test"
import openBunSqlite from "../connectors/bun-sqlite.ts"
import { createDatabase, outsideTransaction } from "./database.ts"
import type { ConnectorSession } from "./connector.ts"
import { migrate, migrationStatus } from "./migrate.ts"

function memory(name: string) {
  return openBunSqlite({ name, dialect: "sqlite", path: ":memory:" })
}

test("another database's transaction leaves both scopes in force", async () => {
  const a = createDatabase("a", "sqlite", () => memory("a"))
  const b = createDatabase("b", "sqlite", () => memory("b"))
  try {
    await a.transaction(async (left) => {
      await b.transaction(async (right) => {
        expect(await left.first`select 1 as n`).toEqual({ n: 1 })
        expect(await right.first`select 2 as n`).toEqual({ n: 2 })
        expect(() => b.sql`select 1`).toThrow("use the tx argument")
        expect(() => a.sql`select 1`).toThrow("use the tx argument")
      })
    })
  } finally {
    await a.close()
    await b.close()
  }
})

test("a timer started inside a transaction sees its end", async () => {
  const db = createDatabase("timer", "sqlite", () => memory("timer"))
  const done = Promise.withResolvers<void>()
  let work: Promise<unknown> | undefined
  await db.transaction(async (tx) => {
    work = new Promise<void>((resolve) => setTimeout(resolve, 0)).then(async () => {
      await done.promise
      await expect(Promise.resolve(tx.first`select 1`)).rejects.toThrow()
      return db.first`select 1 as n`
    })
    await tx.exec("select 1")
  })
  done.resolve()
  expect(await work).toEqual({ n: 1 })
  await db.close()
})

for (const operation of [migrate, migrationStatus]) {
  test(operation.name + " refuses a reservation before taking a connection", async () => {
    let calls = 0
    const db = createDatabase("pool", "sqlite", async () => {
      const session = await memory("pool")
      return {
        ...session,
        concurrent: true,
        reserve: async () => {
          calls++
          throw new Error("unexpected reservation")
        },
      }
    })
    try {
      await db.transaction(async () => {
        await outsideTransaction(db, async () => {
          expect(await db.first`select 1 as n`).toEqual({ n: 1 })
        })
        await expect(operation(db, [])).rejects.toThrow(
          "HAMUR_E5590 Run migrate or migrationStatus after the transaction ends",
        )
      })
      expect(calls).toBe(0)
    } finally {
      await db.close()
    }
  })
}

/** A server that answers in turn, a tick per statement; after a failed one it refuses the rest, as Postgres does. */
function pipe(pipelined: boolean) {
  const log: string[] = []
  const seen = { log, waiting: 0, most: 0 }
  let last: Promise<unknown> = Promise.resolve()
  let failed = false
  const answer = <T>(text: string, value: T): Promise<T> => {
    log.push(text)
    seen.most = Math.max(seen.most, ++seen.waiting)
    const turn = last.then(async () => {
      await Bun.sleep(0)
      seen.waiting--
      if (failed) throw new Error("current transaction is aborted")
      if (text.startsWith("fail")) {
        failed = true
        throw new Error(text)
      }
      return value
    })
    last = turn.catch(() => {})
    return turn
  }
  const session: ConnectorSession = {
    pipelined,
    all: (text) => answer(text, [{ text }]),
    run: (text) => answer(text, { changes: 1 }),
    exec: (text) => answer(text, undefined),
  }
  const scope = async <R>(fn: () => Promise<R>): Promise<R> => {
    try {
      const result = await fn()
      log.push("commit")
      return result
    } catch (error) {
      log.push(`undo with ${seen.waiting} waiting`)
      failed = false
      throw error
    }
  }
  const db = createDatabase("pipe", "postgres", () => ({
    ...session,
    transaction: (fn) => scope(() => fn({ ...session, savepoint: (inner) => scope(() => inner(session)) })),
    reserve: () => Promise.reject(new Error("unexpected reservation")),
    close: async () => {},
  }))
  return { db, seen }
}

test("a batch sends its statements together and keeps the list's order", async () => {
  const { db, seen } = pipe(true)
  expect(await db.batch([db.sql`one`, db.run`two`, db.first`three`])).toEqual([
    [{ text: "one" }],
    { changes: 1 },
    { text: "three" },
  ])
  expect(seen).toEqual({ log: ["one", "two", "three", "commit"], waiting: 0, most: 3 })
  await db.transaction((tx) => tx.batch([tx.run`four`, tx.run`five`, tx.run`six`, tx.run`seven`]))
  expect(seen.most).toBe(4)
})

test("a batch waits for every statement it sent and throws the first that failed", async () => {
  const { db, seen } = pipe(true)
  await expect(db.batch([db.run`one`, db.run`fail two`, db.run`three`])).rejects.toThrow("fail two")
  expect(seen.log).toEqual(["one", "fail two", "three", "undo with 0 waiting"])
  seen.log.length = 0
  await db.transaction(async (tx) => {
    await expect(tx.batch([tx.run`fail four`, tx.run`five`])).rejects.toThrow("fail four")
    await tx.run`six`
  })
  expect(seen.log).toEqual(["fail four", "five", "undo with 0 waiting", "six", "commit"])
})

test("a large batch has at most 250 statements on their way, and none is sent after a failed part", async () => {
  const { db, seen } = pipe(true)
  const results = await db.batch(Array.from({ length: 600 }, (_, index) => db.first`select ${index}`))
  expect(results).toHaveLength(600)
  expect(seen.most).toBe(250)
  seen.log.length = 0
  await expect(
    db.batch(Array.from({ length: 600 }, (_, index) => (index === 3 ? db.run`fail` : db.run`write`))),
  ).rejects.toThrow("fail")
  expect(seen.log.filter((text) => text === "write")).toHaveLength(249)
})

test("a batch goes one statement at a time where the connector does not send them together", async () => {
  const { db, seen } = pipe(false)
  await expect(db.batch([db.run`one`, db.run`fail two`, db.run`three`])).rejects.toThrow("fail two")
  expect(seen).toMatchObject({ log: ["one", "fail two", "undo with 0 waiting"], most: 1 })
})

test("a batch with a statement that ends its transaction goes one at a time", async () => {
  for (const text of [
    "commit",
    "ROLLBACK",
    "/* now */ Abort",
    "end",
    "/* now */ end",
    "-- now\nend",
    "prepare transaction 'x'",
  ]) {
    const { db, seen } = pipe(true)
    const strings = Object.assign([text], { raw: [text] })
    await expect(db.batch([db.run`fail`, db.run(strings), db.run`write`])).rejects.toThrow("fail")
    expect(seen.log).toEqual(["fail", "undo with 0 waiting"])
  }
  const { db, seen } = pipe(true)
  await db.batch([db.run`select case when true then 1 end`, db.run`select 1`])
  expect(seen.most).toBe(2)
})
