import { expect, test } from "bun:test"
import openBunSqlite from "../connectors/bun-sqlite.ts"
import { createDatabase, outsideTransaction } from "./database.ts"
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
