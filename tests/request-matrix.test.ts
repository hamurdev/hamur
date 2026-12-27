import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import { join } from "node:path"
import { compressing, compressionSteps } from "../packages/hamur/src/presets/encode.ts"
import {
  answerLines,
  answersOf,
  checkRecord,
  type Answer,
  differences,
  readRecord,
  RECORDS,
  writeRecord,
} from "./utils/request-matrix.ts"
import { APPS, PUBLIC_FILES } from "./utils/request-matrix-apps.ts"

const saved = process.env.HAMUR_KEY
beforeAll(() => {
  process.env.HAMUR_KEY = Buffer.alloc(32, 7).toString("base64url")
})
afterAll(() => {
  if (saved === undefined) delete process.env.HAMUR_KEY
  else process.env.HAMUR_KEY = saved
})

test("CSP nonces starting with a duration are hidden before masking timings and hashing the body", () => {
  const answer = (nonce: string) =>
    answerLines(
      "200",
      [["content-security-policy", `script-src 'nonce-${nonce}'`]],
      `<script nonce="${nonce}">4ms</script>\n`,
    )
  const result = answer("4ms/hf0AbcDE==")
  expect(result.body).toBe('<script nonce="<nonce>"><ms></script>\n')
  expect(result.lines).toContain("content-security-policy: script-src 'nonce-<nonce>'")
  expect(result.lines.at(-1)).toContain("sha256")
  expect(result).toEqual(answer("xYzAbcDeFgHi=="))
})

/** Each answer without the order of its calls. */
const sentOnly = (answers: Map<string, string[]>) =>
  new Map([...answers].map(([name, lines]) => [name, lines.filter((line) => !/^(calls|after): /.test(line))]))
const linesOf = (answers: Map<string, Answer>) => new Map([...answers].map(([name, { lines }]) => [name, lines]))
const answersIn = (answers: Map<string, string[]>) => new Map([...answers].map(([name, lines]) => [name, { lines }]))

describe("the answers of each app are the recorded ones", () => {
  for (const app of APPS)
    test(app.name, async () => checkRecord(`request-matrix/${app.name}`, await answersOf(app)), 60_000)
})

for (const app of APPS.filter((app) => app.name.startsWith("guarded-cdn"))) {
  test(`repeating ${app.name} keeps each response's cache policy isolated`, async () => {
    const replies = await answersOf({ ...app, asks: [...app.asks, ...app.asks] })
    const lines = [...replies.values()].map((answer) => answer.lines)
    expect(lines).toHaveLength(2 * app.asks.length)
    expect(lines.slice(app.asks.length)).toEqual(lines.slice(0, app.asks.length))
  })
}

describe("the answer entry point gives the same recorded responses and callbacks", () => {
  for (const app of APPS)
    test(
      app.name,
      async () =>
        checkRecord(
          `request-matrix/${app.name}`,
          await answersOf(app, {
            around: (handler) => ({ fetch: async (request, platform) => handler.answer(request, platform) }),
          }),
        ),
      60_000,
    )
})

describe("a file found by the build's table is answered as one found on the disk", () => {
  for (const app of APPS)
    test(
      app.name,
      async () => {
        const record = readRecord(await Bun.file(join(RECORDS, `${app.name}.txt`)).text())
        const answers = await answersOf(app, { listed: app.files ?? PUBLIC_FILES })
        expect(differences(sentOnly(record), answersIn(sentOnly(linesOf(answers))))).toBe("")
      },
      60_000,
    )
})

describe("the steps of a platform leave the answers as they are", () => {
  const COMPRESS = { threshold: 0, encodings: ["gzip" as const] }
  const gzip = { "accept-encoding": "gzip" }

  for (const app of APPS) {
    test(`${app.name}, asked for no coding`, async () => {
      const answers = await answersOf(app, { platformSteps: compressionSteps(COMPRESS) })
      await checkRecord(`request-matrix/${app.name}`, answers)
    }, 60_000)

    test(`${app.name}, compressed as by a wrapper of the handler`, async () => {
      const wrapped = await answersOf(app, { headers: gzip, around: (handler) => compressing(handler, COMPRESS) })
      const stepped = await answersOf(app, { headers: gzip, platformSteps: compressionSteps(COMPRESS) })
      expect(differences(sentOnly(linesOf(wrapped)), answersIn(sentOnly(linesOf(stepped))))).toBe("")
    }, 60_000)
  }
})

test("each app has a record of its own, and each record an app", async () => {
  const names = APPS.map(({ name }) => name)
  expect(new Set(names).size).toBe(names.length)
  expect((await readdir(RECORDS)).sort()).toEqual(names.map((name) => `${name}.txt`).sort())
})

test("a record reads back as it was written, and a changed, a missing and a new answer are named", () => {
  const answer = (...lines: string[]) => ({ lines })
  const record = readRecord(
    writeRecord(
      new Map([
        ["GET /a", answer("200", "x-a: 1", "body: a")],
        ["GET /b", answer("404", "body: none")],
        ["GET /c", answer("200", "x-a: 1", "body: a")],
      ]),
    ),
  )
  expect(Object.fromEntries(record)).toEqual({
    "GET /a": ["200", "x-a: 1", "body: a"],
    "GET /b": ["404", "body: none"],
    "GET /c": ["200", "x-a: 1", "body: a"],
  })
  expect(differences(record, new Map([...record].map(([name, lines]) => [name, { lines }])))).toBe("")
  const now = new Map([
    ["GET /a", answer("200", "x-a: 1", "body: a")],
    ["GET /c", answer("500", "x-a: 1", "body: a")],
    ["GET /d", answer("200")],
  ])
  expect(differences(record, now)).toBe(
    [
      "3 of 3 answers are not the recorded ones",
      "GET /b\n  is recorded and no longer asked",
      "GET /c\n  - 200\n  + 500",
      "GET /d\n  is asked and not recorded",
    ].join("\n\n"),
  )
})

test("an answer whose lines come in another order or once more is not the recorded one", () => {
  const record = new Map([["GET /a", ["200", "call a", "call b"]]])
  const answer = (...lines: string[]) => new Map([["GET /a", { lines }]])
  expect(differences(record, answer("200", "call b", "call a"))).toBe(
    "1 of 1 answers are not the recorded ones\n\nGET /a\n  the same lines in another order, now:\n    200\n    call b\n    call a",
  )
  expect(differences(record, answer("200", "call a", "call b", "call b"))).toBe(
    "1 of 1 answers are not the recorded ones\n\nGET /a\n  + call b",
  )
})
