import { HAMUR_E5590 } from "../diagnostics/HAMUR_E5590.ts"
import { createLock } from "./lock.ts"
import { DiagnosticError } from "hamur/server/internal"
import { HAMUR_E5537 } from "../diagnostics/HAMUR_E5537.ts"
import { withSpan } from "hamur/server"
import type { Database, Dialect, Query, Transaction } from "../types.ts"
import type { Connector, ConnectorSession, ReservedSession, TransactionSession } from "./connector.ts"
import { compile, type Refused } from "./query.ts"
import { HAMUR_E5536 } from "../diagnostics/HAMUR_E5536.ts"
import { HAMUR_E5553 } from "../diagnostics/HAMUR_E5553.ts"
import { HAMUR_E5554 } from "../diagnostics/HAMUR_E5554.ts"
import { HAMUR_E5555 } from "../diagnostics/HAMUR_E5555.ts"
import { HAMUR_E5556 } from "../diagnostics/HAMUR_E5556.ts"
import { HAMUR_E5574 } from "../diagnostics/HAMUR_E5574.ts"
import { HAMUR_E5575 } from "../diagnostics/HAMUR_E5575.ts"
import { HAMUR_E5576 } from "../diagnostics/HAMUR_E5576.ts"
import { HAMUR_E5577 } from "../diagnostics/HAMUR_E5577.ts"
import { HAMUR_E5578 } from "../diagnostics/HAMUR_E5578.ts"

type Reserve = <R>(fn: (session: ReservedSession) => Promise<R>) => Promise<R>

const reservations = new WeakMap<Database, Reserve>()
const detachers = new WeakMap<Database, <R>(fn: () => Promise<R>) => Promise<R>>()

/**
 * Runs `fn`, which uses `db` the way code outside a transaction does, from inside `db.transaction` too: on a pool the calls
 * take another connection. Where one connection serves the process (SQLite) they would wait for the transaction that waits for
 * them, so that fails with what to do instead.
 */
export function outsideTransaction<R>(db: Database, fn: () => Promise<R>): Promise<R> {
  const detach = detachers.get(db)
  if (!detach) throw new DiagnosticError(HAMUR_E5553, {})
  return detach(fn)
}

/** Runs `fn` on one connection of `db` for a migration run; on sqlite under the process lock, so the app's statements wait. */
export function reserveConnection<R>(db: Database, fn: (session: ReservedSession) => Promise<R>): Promise<R> {
  const reserve = reservations.get(db)
  if (!reserve) throw new DiagnosticError(HAMUR_E5554, {})
  return reserve(fn)
}

type Kind = "all" | "first" | "run"

interface Core {
  readonly name: string
  readonly dialect: Dialect
}

interface QueryInfo {
  core: Core
  text: string
  kind: Kind
  params: unknown[]
  refused?: Refused
}

interface TransactionState {
  ended: boolean
  /** The first statement of the transaction that failed on postgres. */
  failed?: { error: unknown }
}

interface AsyncStorage<T> {
  getStore(): T | undefined
  run<R>(store: T, fn: () => R): R
}

type Scope = {
  AsyncLocalStorage?: new <T>() => AsyncStorage<T>
  process?: { getBuiltinModule?: (id: string) => { AsyncLocalStorage?: new <T>() => AsyncStorage<T> } | undefined }
}

/** bun, node, and cloudflare with `nodejs_compat`; without one the misuse checks are off. */
function asyncStorage<T>(): AsyncStorage<T> | undefined {
  const scope = globalThis as Scope
  const Storage = scope.AsyncLocalStorage ?? scope.process?.getBuiltinModule?.("node:async_hooks")?.AsyncLocalStorage
  return Storage ? new Storage<T>() : undefined
}

const queries = new WeakMap<object, QueryInfo>()

const answered = <T>(work: Promise<T>, refused: Refused | undefined): Promise<T> =>
  refused
    ? work.catch((error: unknown) => {
        throw refused(error)
      })
    : work

/** The statements of one batch on their way at a time: what a very large batch holds in memory at once. */
const PIPELINED = 250

/** Sent behind a failed statement, one of these ends its transaction and lets the statements after it commit. */
const ENDS_TRANSACTION = /\b(?:commit|rollback|abort|prepare\s+transaction)\b|(?:^|;|\*\/|--[^\r\n]*[\r\n])\s*end\b/i

const SYSTEM: Record<Dialect, string> = { sqlite: "sqlite", postgres: "postgresql", mysql: "mysql" }

class SqlQuery<R> implements Query<R> {
  readonly text: string
  readonly values: Query<R>["values"]
  #start: () => Promise<R>
  #promise?: Promise<R>

  constructor(text: string, values: Query<R>["values"], start: () => Promise<R>) {
    this.text = text
    this.values = values
    this.#start = start
  }

  then<A = R, B = never>(
    onfulfilled?: ((value: R) => A | PromiseLike<A>) | null,
    onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): Promise<A | B> {
    this.#promise ??= this.#start()
    return this.#promise.then(onfulfilled, onrejected)
  }
}

/**
 * One connection's `Database`. `open` makes the connector at the first query. On sqlite one connection serves the
 * process, so every statement and transaction runs under one lock.
 */
export function createDatabase(
  name: string,
  dialect: Dialect,
  open: () => Connector | Promise<Connector>,
  onClose?: (db: Database) => void,
): Database {
  const transactions = asyncStorage<TransactionState | undefined>()
  const core: Core = { name, dialect }
  const lock = dialect === "sqlite" ? createLock() : undefined
  const serial = <T>(session: Connector, fn: () => Promise<T>): Promise<T> =>
    lock && !session.concurrent ? lock(fn) : fn()
  let connector: Promise<Connector> | undefined
  let closing: Promise<void> | undefined
  let closed = false

  const connection = (): Promise<Connector> => {
    if (closing) return Promise.reject(new DiagnosticError(HAMUR_E5537, { name }))
    connector ??= Promise.resolve()
      .then(open)
      .catch((error: unknown) => {
        connector = undefined
        throw error
      })
    return connector
  }

  const perform = (session: ConnectorSession, kind: Kind | "exec", text: string, params: unknown[]): Promise<unknown> =>
    withSpan(
      `db.query ${name}`,
      async () => {
        if (kind === "exec") return session.exec(text)
        if (kind === "run") return session.run(text, params)
        const rows = await session.all(text, params)
        return kind === "first" ? rows[0] : rows
      },
      { kind: "client", attributes: { "db.system.name": SYSTEM[dialect], "db.query.text": text } },
    )

  const inside = () => transactions?.getStore()?.ended === false

  const misuse = (method: string): void => {
    if (inside()) throw new DiagnosticError(HAMUR_E5536, { method })
  }

  const outside = async (method: string, kind: Kind | "exec", text: string, params: unknown[]): Promise<unknown> => {
    misuse(method)
    const session = await connection()
    return serial(session, () => {
      if (closed) throw new DiagnosticError(HAMUR_E5537, { name })
      return perform(session, kind, text, params)
    })
  }

  const tagged =
    (
      method: string,
      kind: Kind,
      run: (method: string, kind: Kind, text: string, params: unknown[]) => Promise<unknown>,
      guarded: boolean,
    ) =>
    (strings: TemplateStringsArray, ...values: unknown[]) => {
      if (guarded) misuse(method)
      const { text, values: given, params, refused } = compile(method, name, dialect, strings, values)
      const query = new SqlQuery(text, given, () => answered(run(method, kind, text, params), refused))
      queries.set(query, { core, text, kind, params, ...(refused ? { refused } : {}) })
      return query
    }

  const inBatch = (queryList: readonly Query<unknown>[]): QueryInfo[] =>
    queryList.map((query) => {
      const info = typeof query === "object" && query !== null ? queries.get(query) : undefined
      if (!info) throw new DiagnosticError(HAMUR_E5555, { name })
      if (info.core !== core) throw new DiagnosticError(HAMUR_E5556, { name, coreName: info.core.name })
      return info
    })

  const runAll = async (session: ConnectorSession, infos: QueryInfo[]): Promise<unknown[]> => {
    const results: unknown[] = []
    const together = session.pipelined && !infos.some(({ text }) => ENDS_TRANSACTION.test(text)) ? PIPELINED : 1
    for (let start = 0; start < infos.length; start += together) {
      const sent = infos
        .slice(start, start + together)
        .map((info) => answered(perform(session, info.kind, info.text, info.params), info.refused))
      for (const settled of await Promise.allSettled(sent)) {
        if (settled.status === "rejected") throw settled.reason
        results.push(settled.value)
      }
    }
    return results
  }

  const transaction = async <R>(body: (session: TransactionSession) => Promise<R>): Promise<R> => {
    const session = await connection()
    return serial(session, () => {
      if (closed) throw new DiagnosticError(HAMUR_E5537, { name })
      return session.transaction(body)
    })
  }

  /** The connector's own batch, one round trip; one span for it, its texts joined by `; ` as OpenTelemetry names a batch. */
  const ownBatch = async (
    session: Connector & Required<Pick<Connector, "batch">>,
    infos: QueryInfo[],
  ): Promise<unknown[]> => {
    const statements = infos.map((info) => ({
      kind: info.kind === "run" ? ("run" as const) : ("all" as const),
      text: info.text,
      params: info.params,
    }))
    const results = await serial(session, () => {
      if (closed) throw new DiagnosticError(HAMUR_E5537, { name })
      return withSpan(`db.query ${name}`, () => session.batch(statements), {
        kind: "client",
        attributes: {
          "db.system.name": SYSTEM[dialect],
          "db.query.text": statements.map((statement) => statement.text).join("; "),
          "db.operation.batch.size": statements.length,
        },
      })
    })
    return results.map((result, index) => (infos[index]!.kind === "first" ? (result as unknown[])[0] : result))
  }

  const scoped = (session: TransactionSession, state: TransactionState): Transaction => {
    const live = (method: string) => {
      if (state.ended) throw new DiagnosticError(HAMUR_E5574, { method })
    }
    // A failed statement aborts a postgres transaction, whose COMMIT then rolls back without an error.
    const watched = <T>(work: Promise<T>): Promise<T> =>
      dialect === "postgres"
        ? work.catch((error: unknown) => {
            state.failed ??= { error }
            throw error
          })
        : work
    const run = async (method: string, kind: Kind, text: string, params: unknown[]) => {
      live(method)
      return watched(perform(session, kind, text, params))
    }
    return {
      name,
      dialect,
      sql: tagged("sql", "all", run, false) as Transaction["sql"],
      first: tagged("first", "first", run, false) as Transaction["first"],
      run: tagged("run", "run", run, false) as Transaction["run"],
      async exec(text) {
        live("exec")
        await watched(perform(session, "exec", text, []))
      },
      batch: (async (queryList: readonly Query<unknown>[]) => {
        live("batch")
        const infos = inBatch(queryList)
        return session.savepoint((point) => runAll(point, infos))
      }) as Transaction["batch"],
    }
  }

  const detach = async <R>(fn: () => Promise<R>): Promise<R> => {
    if (!inside()) return fn()
    if (lock && !(await connection()).concurrent) {
      throw new DiagnosticError(HAMUR_E5575, { name })
    }
    return transactions!.run(undefined, fn)
  }

  const reserve: Reserve = async (fn) => {
    if (inside()) throw new DiagnosticError(HAMUR_E5590, {})
    const session = await connection()
    return serial(session, () => {
      if (closed) throw new DiagnosticError(HAMUR_E5537, { name })
      return session.reserve(fn)
    })
  }

  const database: Database = {
    name,
    dialect,
    sql: tagged("sql", "all", outside, true) as Database["sql"],
    first: tagged("first", "first", outside, true) as Database["first"],
    run: tagged("run", "run", outside, true) as Database["run"],
    async exec(text) {
      await outside("exec", "exec", text, [])
    },
    batch: (async (queryList: readonly Query<unknown>[]) => {
      misuse("batch")
      const infos = inBatch(queryList)
      const session = await connection()
      if (session.batch) return ownBatch(session as Connector & Required<Pick<Connector, "batch">>, infos)
      return transaction((inner) => runAll(inner, infos))
    }) as Database["batch"],
    async transaction(fn) {
      if (inside()) throw new DiagnosticError(HAMUR_E5576, {})
      return transaction(async (session) => {
        const state: TransactionState = { ended: false }
        try {
          const result = await (transactions
            ? transactions.run(state, () => fn(scoped(session, state)))
            : fn(scoped(session, state)))
          if (holdsQuery(result)) throw new DiagnosticError(HAMUR_E5577, {})
          if (state.failed) {
            throw new DiagnosticError(
              HAMUR_E5578,
              {},
              {
                cause: state.failed.error,
              },
            )
          }
          return result
        } finally {
          state.ended = true
        }
      })
    },
    close() {
      if (inside())
        return Promise.reject(
          new Error("db.close was called inside db.transaction; close it after the transaction ends"),
        )
      closing ??= (async () => {
        onClose?.(database)
        const opened = connector
        const mark = async () => {
          closed = true
        }
        await (lock ? lock(mark) : mark())
        if (opened) await (await opened.catch(() => undefined))?.close()
      })()
      return closing
    },
  }
  reservations.set(database, reserve)
  detachers.set(database, detach)
  return database
}

function holdsQuery(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false
  return (
    queries.has(value) ||
    (Array.isArray(value) && value.some((item) => typeof item === "object" && item !== null && queries.has(item)))
  )
}
