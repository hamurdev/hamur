import { afterEach, describe, expect, spyOn, test } from "bun:test"
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { addBuildLogSink, setBuildLogLevel } from "../log/index.ts"
import type { HamurContext } from "./context.ts"
import { APP_MODULES_INPUT, CLIENT_ENTRY_INPUT, ISLANDS_INPUT } from "./manifest.ts"
import { createContentMemo } from "./memo.ts"
import { JOIN_STEP, joinStart, runOrder, startRuns } from "./start-chunks.ts"

type Outputs = Bun.BuildMetafile["outputs"]

const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

/** A chunk with what it imports; `~` before a name is an `import()`. */
function chunk(imports = "", { point, input, bytes = 10 }: { point?: string; input?: string; bytes?: number } = {}) {
  return {
    bytes,
    inputs: { [input ?? point ?? `/app/node_modules/lib/${imports}.js`]: { bytesInOutput: bytes } },
    imports: imports
      .split(" ")
      .filter(Boolean)
      .map((name) => ({
        path: `./${name.replace("~", "")}.js`,
        kind: name.startsWith("~") ? "dynamic-import" : "import-statement",
      })),
    exports: [],
    ...(point ? { entryPoint: point } : {}),
  } as Outputs[string]
}

const outputs = (chunks: Record<string, Outputs[string]>): Outputs =>
  Object.fromEntries(Object.entries(chunks).map(([name, output]) => [`./${name}.js`, output]))

const start = {
  entry: chunk("e1 e2 ~modules ~root ~page", { point: CLIENT_ENTRY_INPUT }),
  modules: chunk("e1 m1 m2", { point: APP_MODULES_INPUT }),
  root: chunk("m1 r1 r2", { point: "/app/app.tsx" }),
  page: chunk("r2 r1 m2", { point: "/app/pages/index.tsx" }),
  ...Object.fromEntries(["e1", "e2", "m1", "m2", "r1", "r2"].map((name) => [name, chunk()])),
}
const START = [CLIENT_ENTRY_INPUT, APP_MODULES_INPUT]
const runs = (
  chunks: Record<string, Outputs[string]>,
  { inputs = {}, afterStart = [] as string[], entrypoints = START } = {},
) =>
  startRuns({ inputs, outputs: outputs({ ...start, ...chunks }) } as Bun.BuildMetafile, {
    ownDirs: ["/app"],
    entrypoints,
    afterStart,
  }).map((run) => run.map((path) => path.slice(2, -3)).join(" "))

describe("startRuns", () => {
  test("gives the entry and the plugins a run each, and leaves out what the root and the pages load", () => {
    expect(runs({})).toEqual(["e1 e2", "m1 m2"])
  })

  test("parts the packages' code from the app's, but for a few bytes of packages between it, and never changes the order", () => {
    const own = (name: string) => chunk("", { input: `/app/lib/${name}.ts` })
    const large = chunk("", { bytes: 40_000 })
    expect(
      runs({
        modules: chunk("m1 m2 m3 m4 m5 m6 m7", { point: APP_MODULES_INPUT }),
        ...{ m2: large, m3: own("m3"), m4: chunk(), m5: own("m5"), m6: large, m7: chunk() },
      }),
    ).toEqual(["e1 e2", "m1 m2", "m3 m4 m5", "m6 m7"])
  })

  test("joins what an island loads only where the island runs the chunks side by side and in the same order", () => {
    const point = ISLANDS_INPUT
    const modules = chunk("m1 m2 m3", { point: APP_MODULES_INPUT })
    const withIsland = (imports: string) =>
      runs({ modules, m3: chunk(), x: chunk(), islands: chunk(imports, { point }) })
    expect(withIsland("m1 m2 m3")).toEqual(["e1 e2", "m1 m2 m3"])
    expect(withIsland("m2")).toEqual(["e1 e2"])
    expect(withIsland("m1 m2")).toEqual(["e1 e2", "m1 m2"])
    expect(withIsland("m2 m1 m3")).toEqual(["e1 e2"])
    expect(withIsland("m1 x m2 m3")).toEqual(["e1 e2", "m2 m3"])
  })

  test("takes an entry point that loads after the start as part of a page", () => {
    const box = chunk("m2", { point: "/app/islands/Box.tsx" })
    expect(runs({ box })).toEqual(["e1 e2"])
    expect(runs({ box }, { afterStart: ["/app/islands/Box.tsx"] })).toEqual(["e1 e2", "m1 m2"])
  })

  test("takes an entry point that a page also loads with import() as loaded without the start", () => {
    const file = "/app/islands/Box.tsx"
    const chunks = { box: chunk("m2", { point: file }), page: chunk("m1 m2 ~box", { point: "/app/pages/index.tsx" }) }
    expect(runs(chunks, { entrypoints: [...START, file] })).toEqual(["e1 e2"])
    expect(runs(chunks, { entrypoints: [...START, file], afterStart: [file] })).toEqual(["e1 e2", "m1 m2"])
    expect(runs(chunks)).toEqual(["e1 e2", "m1 m2"])
  })

  test("takes every entry point as loaded without the start when one that was asked for is not found", () => {
    const chunks = {
      box: chunk("m2", { point: "/app/islands/Box.tsx" }),
      page: chunk("~box", { point: "/app/page.tsx" }),
    }
    expect(runs(chunks, { entrypoints: [...START, "/app/islands/Box"] })).toEqual(["e1 e2"])
  })

  test("keeps apart what an import() of the entry's own modules loads before the plugins", () => {
    const late = chunk("m2 m1", { point: "/app/late.ts" })
    const e2 = chunk("~late", { input: "/app/router.options.ts" })
    const inputs = {
      "/app/router.options.ts": { bytes: 1, imports: [{ path: "./late.js", kind: "dynamic-import" }] },
    }
    expect(runs({ late, e2 }, { inputs })).toEqual(["e1 e2"])
  })

  test("leaves the file of an entry point alone, also inside the start", () => {
    expect(runs({ m2: chunk("", { point: "/app/pages/two.tsx" }) })).toEqual(["e1 e2"])
  })

  test("is empty with neither the page's client nor the islands runtime", () => {
    const { entry: _, ...rest } = start
    expect(startRuns({ inputs: {}, outputs: outputs(rest) }, { ownDirs: ["/app"], entrypoints: START })).toEqual([])
  })

  test("joins what the islands runtime imports where it is the start of every document", () => {
    const box = "/app/islands/Box.tsx"
    const register = "/app/register.ts"
    const chunks = {
      runtime: chunk("i1 i2 i3 ~box", { point: ISLANDS_INPUT }),
      box: chunk("i2 b1", { point: box }),
      ...Object.fromEntries(["i1", "i2", "i3", "b1"].map((name) => [name, chunk()])),
    }
    const joined = (more: Record<string, Outputs[string]> = {}, entrypoints = [ISLANDS_INPUT, box]) =>
      startRuns(
        { inputs: {}, outputs: outputs({ ...chunks, ...more }) },
        { ownDirs: ["/app"], entrypoints, afterStart: [box] },
      )
    expect(joined()).toEqual([["./i1.js", "./i2.js", "./i3.js"]])
    expect(joined({ register: chunk("i3", { point: register }) }, [ISLANDS_INPUT, box, register])).toEqual([
      ["./i1.js", "./i2.js"],
    ])
  })
})

const CODE: Record<string, string> = {
  entry: 'import{a}from"/_hamur/e1.js";import"/_hamur/e2.js";await import("/_hamur/modules.js");a();\n',
  modules: "export const plugins=[];\n",
  e1: 'export let count=0;export const a=()=>count++;(globalThis.ran??=[]).push("e1");\n',
  e2: 'import{count}from"/_hamur/e1.js";export const read=()=>count;(globalThis.ran??=[]).push("e2");\n',
}

async function scratch() {
  const dir = await mkdtemp(join(tmpdir(), "hamur-start-chunks-"))
  dirs.push(dir)
  return dir
}

interface Join2Options {
  minify?: boolean
  baseURL?: string
  /** The text every chunk's source map holds as its source; without it the build writes no maps. */
  source?: string
  memo?: ReturnType<typeof createContentMemo>
}

async function join2(
  code: Record<string, string> = {},
  { minify = true, baseURL = "/", source, memo }: Join2Options = {},
) {
  const outdir = await scratch()
  for (const [name, text] of Object.entries({ ...CODE, ...code })) {
    await writeFile(join(outdir, `${name}.js`), text)
    if (source === undefined) continue
    const map = { version: 3, sources: [`../${name}.ts`], sourcesContent: [source], names: [], mappings: "AAAA" }
    await writeFile(join(outdir, `${name}.js.map`), JSON.stringify(map))
  }
  const before = await readdir(outdir)
  const metafile = {
    inputs: {},
    outputs: outputs({
      entry: chunk("e1 e2 ~modules", { point: CLIENT_ENTRY_INPUT }),
      modules: chunk("", { point: APP_MODULES_INPUT }),
      e1: chunk("", { input: "/app/node_modules/lib/e1.js" }),
      e2: chunk("e1", { input: "/app/node_modules/lib/e2.js" }),
    }),
  } as Bun.BuildMetafile
  const lines: string[] = []
  const level = setBuildLogLevel("debug")
  const remove = addBuildLogSink({ write: (record) => void lines.push(record.msg) })
  try {
    const hamur = { options: { app: { baseURL, buildAssetsDir: "/_hamur/" }, dev: false } } as HamurContext
    const result = await joinStart(hamur, metafile, {
      ownDirs: ["/app"],
      entrypoints: START,
      outdir,
      minify,
      maps: source !== undefined,
      ...(memo ? { memo } : {}),
    })
    return { outdir, before, metafile, result, reason: lines.filter((line) => line.startsWith("start chunks")) }
  } finally {
    remove()
    setBuildLogLevel(level)
  }
}

describe("joinStart", () => {
  test("writes one file in place of the chunks, with their exports, their order and their live bindings", async () => {
    const { outdir, result, reason } = await join2()
    expect(reason).toEqual([])
    expect((await readdir(outdir)).sort()).toEqual(["entry.js", "modules.js", "start-0.js"])
    expect([...result.joined]).toEqual([
      ["./e1.js", "./start-0.js"],
      ["./e2.js", "./start-0.js"],
    ])
    expect(Object.keys(result.metafile.outputs["./start-0.js"]!.inputs)).toEqual([
      "/app/node_modules/lib/e1.js",
      "/app/node_modules/lib/e2.js",
    ])
    expect(runOrder(result.metafile.outputs, ["./entry.js"])).toEqual(["./start-0.js", "./entry.js"])
    const scope = globalThis as { ran?: string[] }
    delete scope.ran
    const file = (await import(join(outdir, "start-0.js"))) as { a(): number; read(): number; count: number }
    expect(scope.ran as string[] | undefined).toEqual(["e1", "e2"])
    file.a()
    expect([file.count, file.read()]).toEqual([1, 1])
  })

  test.each([
    [
      "a top-level await, also behind a conditional arrow",
      { e2: 'export const read=globalThis.fast?()=>1:await import("/_hamur/late.js");\n' },
      "start chunks not joined from ./e2.js on: it has a top-level await (/app/node_modules/lib/e2.js)",
    ],
    [
      "two chunks with an export of one name",
      { e2: "export const a=1;\n" },
      "start chunks not joined: ./e1.js and ./e2.js both export a",
    ],
    ["a file Bun cannot parse", { e2: "export const = 1;\n" }, "start chunks not joined: "],
  ])("leaves Bun's files alone and says why: %s", async (_, code, reason) => {
    const joined = await join2(code)
    expect(joined.reason).toHaveLength(1)
    expect(joined.reason[0]).toStartWith(reason)
    expect(joined.result.joined.size).toBe(0)
    expect(joined.result.metafile.outputs).toEqual(joined.metafile.outputs)
    expect(await readdir(joined.outdir)).toEqual(joined.before)
    expect(await readFile(join(joined.outdir, "e1.js"), "utf8")).toBe(CODE.e1!)
  })

  const memoIn = (root: string) => createContentMemo({ dir: join(root, "memo"), from: root })
  const textsIn = async (dir: string) =>
    Object.fromEntries(
      await Promise.all(
        (await readdir(dir)).sort().map(async (name) => [name, await readFile(join(dir, name), "utf8")] as const),
      ),
    )

  test.each([{}, { source: "text" }])(
    "takes the joined files of an earlier build of the same chunks: %o",
    async (options) => {
      const root = await scratch()
      const plain = await join2({}, options)
      const cold = await join2({}, { ...options, memo: memoIn(root) })
      const build = spyOn(Bun, "build")
      try {
        const warm = await join2({}, { ...options, memo: memoIn(root) })
        expect(build).not.toHaveBeenCalled()
        for (const { outdir, result } of [cold, warm]) {
          expect(await textsIn(outdir)).toEqual(await textsIn(plain.outdir))
          expect(result).toEqual(plain.result)
        }
      } finally {
        build.mockRestore()
      }
    },
  )

  test("joins again after a change of a chunk, a source map, the public path or an option", async () => {
    const memo = memoIn(await scratch())
    const changed: Array<Parameters<typeof join2>> = [
      [],
      [{ e1: CODE.e1!.replace("count++", "++count") }],
      [{ modules: "export const plugins=[1];\n" }],
      [{}, { minify: false }],
      [{}, { baseURL: "/docs/" }],
      [{}, { source: "one" }],
      [{}, { source: "two" }],
    ]
    for (const [at, [code, options]] of changed.entries()) {
      const kept = await join2(code, { ...options, memo })
      expect(memo.counts("join")).toEqual({ hits: 0, misses: at + 1 })
      expect(await textsIn(kept.outdir)).toEqual(await textsIn((await join2(code, options)).outdir))
    }
  })

  test("joins again when the stored entry is damaged or cut", async () => {
    const root = await scratch()
    const { outdir } = await join2({}, { memo: memoIn(root) })
    const [entry] = [...new Bun.Glob("join/*/*").scanSync({ cwd: join(root, "memo"), absolute: true })]
    const whole = await Bun.file(entry!).bytes()
    for (const broken of [whole.map((byte, at) => (at === whole.length - 9 ? byte ^ 1 : byte)), whole.slice(0, -9)]) {
      await writeFile(entry!, broken)
      const memo = memoIn(root)
      const again = await join2({}, { memo })
      expect(memo.counts("join")).toEqual({ hits: 0, misses: 1 })
      expect(await textsIn(again.outdir)).toEqual(await textsIn(outdir))
      expect(await Bun.file(entry!).bytes()).toEqual(whole)
    }
  })

  test("says why chunks stay apart also when an earlier build found it", async () => {
    const memo = memoIn(await scratch())
    const code = { e2: 'export const read=await import("/_hamur/late.js");\n' }
    const first = await join2(code, { memo })
    const second = await join2(code, { memo })
    expect(memo.counts("join")).toEqual({ hits: 1, misses: 1 })
    expect(second.reason).toHaveLength(1)
    expect(second.reason).toEqual(first.reason)
    expect(second.result.joined.size).toBe(0)
  })

  // A join that returns other bytes for the same input needs a new version; the hash fails until it has one.
  test("the step's version and the hash of its result for a fixed input", async () => {
    const { outdir } = await join2()
    expect(JOIN_STEP.version).toBe(1)
    const bytes = await Bun.file(join(outdir, "start-0.js")).bytes()
    expect(new Bun.CryptoHasher("sha256").update(bytes).digest("hex")).toBe(
      "0c0824b8e4a20e4342d1498579f7dedf7cd7a3f808f514fa42a869fb6d628f5c",
    )
  })
})
