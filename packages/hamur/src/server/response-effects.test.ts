import { afterAll, beforeAll, expect, test } from "bun:test"
import { after, onDispose, answerSent, endRequest, holdAfterWork } from "./after.ts"
import {
  answeredByCache,
  withBypassStatus,
  bypassCache,
  cachedHandler,
  cacheFork,
  keepUnstored,
  leaveCache,
  markCacheBypass,
  markNoStore,
  noStore,
  noteAccessRule,
} from "./cache.ts"
import { hasSignedCookies, flushSignedCookies, setCookie } from "./cookie.ts"
import { configureAppKey } from "./crypto/app-key.ts"
import { armDeadline, clearDeadline } from "./deadline.ts"
import { DRAFT_COOKIE, draftValue, readDraftMode } from "./draft.ts"
import { createEvent, eventInternals, type HamurEvent } from "./event.ts"
import { runHandler } from "./handler.ts"
import { hasSessionWrites, sessionHeaderUse, adoptSessionHeaderUse, useSession } from "./session.ts"
import { memoryDriver } from "./storage/drivers/memory.ts"
import { mountStorage, unmountStorage } from "./storage/index.ts"
import { peekRequestId, getRequestId } from "./telemetry/request-id.ts"

const password = "a-password-that-is-32-chars-long"
const BUILD = { buildId: "0123456789abcdef", dev: false, path: "/" }
const silent = { dev: false, warn: () => {} }

beforeAll(() => {
  configureAppKey(btoa(String.fromCharCode(...new Uint8Array(32).fill(7))), silent)
  mountStorage("marks", memoryDriver())
})
afterAll(async () => {
  configureAppKey(undefined, silent)
  await unmountStorage("marks")
})

function served(headers: Record<string, string> = {}): HamurEvent {
  const event = createEvent(new Request("http://localhost/a", { headers }))
  eventInternals(event).handedOver = false
  return event
}

async function draftCookie(): Promise<string> {
  const event = createEvent(new Request("http://localhost/a"))
  const value = draftValue({ ...BUILD, enabled: false }, Math.floor(Date.now() / 1000), 60)
  setCookie(event, DRAFT_COOKIE, value, { signed: true })
  await flushSignedCookies(event)
  return event.response.headers.getSetCookie()[0]!.split(";")[0]!
}

test("only a handler event waits for the host to send the answer", async () => {
  const plain = createEvent(new Request("http://localhost/a"))
  expect(answerSent(plain)).toBeUndefined()
  const event = served()
  const sent = answerSent(event)
  expect(sent).toBeDefined()
  expect(answerSent(event)).toBe(sent)
  endRequest(event)
  await sent
  expect(answerSent(event)).toBeUndefined()
})

function effects(event: HamurEvent) {
  const state = eventInternals(event)
  const { read, sent } = sessionHeaderUse(event)
  const bypass = withBypassStatus(new Response(), event)
  return Object.entries({
    sessions: hasSignedCookies(event) || hasSessionWrites(event),
    "session header use": read.length + sent.length > 0,
    "bypass status": bypass.headers.get("x-hamur-cache") === "BYPASS",
    "cdn cache control": answeredByCache(event),
    "cdn tags": state.answer.noStore || state.answer.checked || state.draft?.enabled,
    "request id": peekRequestId(event) !== undefined,
    "deadline body": state.deadline !== undefined,
    "after work": holdAfterWork(event, false),
  })
    .filter(([, active]) => active)
    .map(([name]) => name)
}

const WRITERS: Record<string, [(event: HamurEvent) => unknown, string[]]> = {
  "setCookie with signed": [(event) => setCookie(event, "a", "1", { signed: true }), ["sessions"]],
  "a storage session": [(event) => useSession(event, { password, maxAge: 60, storage: "marks" }), ["sessions"]],
  "a header session": [(event) => useSession(event, { password, header: "x-session" }), ["session header use"]],
  "a header session of a cache fork": [
    async (event) => {
      const fork = cacheFork(event, [])
      await useSession(fork, { password, header: "x-session" })
      adoptSessionHeaderUse(event, fork)
    },
    ["session header use"],
  ],
  "a cache bypass with a status header": [(event) => markCacheBypass(event, true), ["bypass status"]],
  "a cached handler that answered": [
    (event) =>
      runHandler(
        cachedHandler(() => "a", { maxAge: 60, base: "marks" }),
        event,
      ),
    ["cdn cache control"],
  ],
  markNoStore: [markNoStore, ["cdn tags"]],
  noStore: [noStore, ["cdn tags"]],
  bypassCache: [bypassCache, ["cdn tags"]],
  leaveCache: [(event) => leaveCache(event, "read a cookie"), ["cdn tags"]],
  keepUnstored: [keepUnstored, ["cdn tags"]],
  noteAccessRule: [(event) => noteAccessRule(event, () => "a rule"), ["cdn tags"]],
  getRequestId: [getRequestId, ["request id"]],
  "event.log": [(event) => event.log, ["request id"]],
  armDeadline: [
    (event) => {
      armDeadline(event, 60)
      clearDeadline(event)
    },
    ["deadline body"],
  ],
  after: [(event) => after(event, () => {}), ["after work"]],
  onDispose: [(event) => onDispose(event, () => {}), ["after work"]],
}

for (const [name, [write, steps]] of Object.entries(WRITERS))
  test(`${name} affects only ${steps.join(", ")}`, async () => {
    const event = served()
    await write(event)
    expect(effects(event)).toEqual(steps)
    endRequest(event)
  })

test("a verified draft cookie affects CDN eligibility only for its request", async () => {
  const draft = served({ cookie: await draftCookie() })
  expect((await readDraftMode(draft, BUILD)).enabled).toBe(true)
  expect(effects(draft)).toEqual(["cdn tags"])
  const other = served()
  await readDraftMode(other, BUILD)
  expect(effects(other)).toEqual([])
})
