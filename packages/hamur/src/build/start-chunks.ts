import { readFile, rm, writeFile } from "node:fs/promises"
import { isAbsolute, join } from "node:path"
import { SourceTextModule } from "node:vm"
import pkg from "../../package.json" with { type: "json" }
import { isInside } from "../dev/watch-paths.ts"
import { buildLogger } from "../log/index.ts"
import { withInlineMap, type SourceMapV3 } from "../shared/sourcemap.ts"
import { publicPath } from "./asset-name.ts"
import { withoutTrailer } from "./chunks.ts"
import type { HamurContext } from "./context.ts"
import { APP_MODULES_INPUT, CLIENT_ENTRY_INPUT, ISLANDS_INPUT, ROUTE_CHUNKS_INPUT } from "./manifest.ts"
import { memoKey, type ContentMemo, type MemoStep } from "./memo.ts"
import { metafilePath, realPath } from "./paths.ts"

type Metafile = Bun.BuildMetafile
type Outputs = Metafile["outputs"]

export interface JoinedStart {
  metafile: Bun.BuildMetafile
  /** The file that holds each joined chunk, by the paths of the metafile. */
  joined: ReadonlyMap<string, string>
}

export interface StartGraph {
  /** The app's folders: code in them is its own, all other code its packages'. */
  ownDirs: readonly string[]
  /** The entry points Bun was asked for, by file; it makes others of what an `import()` names. */
  entrypoints: readonly string[]
  /** Files that are entry points and yet load only after a page's start. */
  afterStart?: readonly string[]
}

const NAMESPACE = "hamur-start"
const VIRTUAL = "hamur-virtual:"
const NOT_JOINED = "start chunks not joined"
const PACKAGES_APART = 32 * 1024
const NAMESPACED = /^[a-z][\w+.-]+:/i

export const JOIN_STEP: MemoStep = { name: "join", version: 1 }

const linksOf = (outputs: Outputs, path: string, kinds: readonly string[]): string[] =>
  outputs[path]!.imports.flatMap((entry) => (kinds.includes(entry.kind) && outputs[entry.path] ? [entry.path] : []))

/** What a load of `roots` runs, in the order it runs it. */
function depthFirst(roots: readonly string[], links: (path: string) => readonly string[]): string[] {
  const seen = new Set<string>()
  const order: string[] = []
  const visit = (path: string) => {
    if (seen.has(path)) return
    seen.add(path)
    links(path).forEach(visit)
    order.push(path)
  }
  roots.forEach(visit)
  return order
}

/** The chunks a load of `roots` runs, in the order it runs them. */
export const runOrder = (outputs: Outputs, roots: readonly string[]): string[] =>
  depthFirst(roots, (path) => linksOf(outputs, path, ["import-statement"]))

/** Every chunk that `roots` load now or later, up to `stops`. */
function reachable(outputs: Outputs, roots: readonly string[], stops: ReadonlySet<string>): Set<string> {
  const seen = new Set(roots)
  for (const path of seen)
    for (const to of linksOf(outputs, path, ["import-statement", "dynamic-import"])) if (!stops.has(to)) seen.add(to)
  return seen
}

/**
 * Whether each chunk of `order` goes with the app's own code, so an edit of the app leaves the files of its packages as they were.
 * Packages of fewer than `PACKAGES_APART` bytes in a row are not worth a file and go with the app's code beside them.
 */
function withApp(outputs: Outputs, order: readonly string[], ownDirs: readonly string[]): boolean[] {
  const own = (input: string) => {
    if (NAMESPACED.test(input) && !isAbsolute(input)) return true
    const path = realPath(metafilePath(input))
    return !/[\\/]node_modules[\\/]/.test(path) && ownDirs.some((dir) => isInside(path, realPath(dir)))
  }
  const sizes = order.map((path) => {
    let app = 0
    let packages = 0
    for (const [input, { bytesInOutput }] of Object.entries(outputs[path]!.inputs))
      if (own(input)) app += bytesInOutput
      else packages += bytesInOutput
    return { app: app > packages, bytes: app + packages }
  })
  const marks: boolean[] = []
  while (marks.length < sizes.length) {
    const next = sizes.findIndex(({ app }, at) => at >= marks.length && app)
    const stretch = sizes.slice(marks.length, next === -1 ? undefined : next)
    const small = stretch.reduce((sum, { bytes }) => sum + bytes, 0) < PACKAGES_APART
    marks.push(...stretch.map(() => small))
    if (next !== -1) marks.push(true)
  }
  return marks
}

/**
 * The entry points of each load that can run a chunk of the start before the start has run them all: the client entry, then the app's
 * modules; every entry point a document loads without them, such as an island; and what the entry's own modules `import()`, such as
 * `app/router.options.ts`, which may come before the app's modules. The pages, the layouts and the app root come after both: the client
 * loads the page before the root and may leave the root out, so no order of the root's chunks holds for every page. In a build without
 * the client entry the islands runtime is the whole start.
 */
function startLoads({ inputs, outputs }: Metafile, { entrypoints, afterStart = [] }: StartGraph): string[][] {
  const fileOf = (input: string) => (input.startsWith(VIRTUAL) ? input : realPath(metafilePath(input)))
  const scripts = Object.keys(outputs).filter((path) => path.endsWith(".js"))
  const points = new Map(
    scripts.flatMap((path) => (outputs[path]!.entryPoint ? [[fileOf(outputs[path]!.entryPoint!), path] as const] : [])),
  )
  const pointsOf = (files: readonly string[]) => files.flatMap((file) => points.get(fileOf(file)) ?? [])
  const startFiles = points.has(CLIENT_ENTRY_INPUT) ? [CLIENT_ENTRY_INPUT, APP_MODULES_INPUT] : [ISLANDS_INPUT]
  const start = pointsOf(startFiles)
  const [entry] = start
  if (!entry || start.length !== startFiles.length) return []
  const loadedBy = (roots: readonly string[]) =>
    [...reachable(outputs, roots, new Set(start))].filter((path) => outputs[path]!.entryPoint)
  const lazy = new Set(scripts.flatMap((path) => linksOf(outputs, path, ["dynamic-import"])))
  const ofPages = new Set([...start, ...pointsOf([ROUTE_CHUNKS_INPUT, ...afterStart])])
  // Bun writes one file for an entry point that is also import()ed, so the metafile does not say that a document may load it.
  const asked = new Set(entrypoints.map(fileOf))
  const found = new Set(Object.values(outputs).flatMap(({ entryPoint }) => (entryPoint ? [fileOf(entryPoint)] : [])))
  const allFound = asked.isSubsetOf(found)
  const alone = [...points].flatMap(([file, path]) =>
    !ofPages.has(path) && (!allFound || asked.has(file) || !lazy.has(path)) ? [path] : [],
  )
  // The import()s of Hamur's virtual modules are the app's modules and the routes, which `start` loads after them.
  const early = runOrder(outputs, [entry])
    .flatMap((path) => Object.keys(outputs[path]!.inputs))
    .flatMap((input) => (input.startsWith(VIRTUAL) ? [] : (inputs[input]?.imports ?? [])))
    .flatMap(({ kind, path }) => (kind === "dynamic-import" && outputs[path] && !start.includes(path) ? [path] : []))
  return [[entry], start, ...loadedBy(alone).map((path) => [path]), ...loadedBy(early).map((path) => [entry, path])]
}

/**
 * The runs of chunks of the start that every load runs side by side and in one order, or not at all. As one file each, every load runs
 * the same chunks in the same order as before.
 */
export function startRuns(metafile: Metafile, graph: StartGraph): string[][] {
  const { outputs } = metafile
  const loads = startLoads(metafile, graph).map((roots) => runOrder(outputs, roots))
  const order = loads[1] ?? []
  const places = loads.map((load) => new Map(load.map((path, at) => [path, at])))
  const together = (path: string, next: string) =>
    places.every((at) => (at.has(path) ? at.get(next) === at.get(path)! + 1 : !at.has(next)))
  const app = withApp(outputs, order, graph.ownDirs)
  const runs: string[][] = []
  for (const [at, path] of order.entries()) {
    // An entry point keeps its file: an import() or the document names it.
    if (outputs[path]!.entryPoint) continue
    const run = runs.at(-1)
    if (run?.at(-1) === order[at - 1] && app[at] === app[at - 1] && together(order[at - 1]!, path)) run!.push(path)
    else runs.push([path])
  }
  return runs.filter((run) => run.length > 1)
}

/** All that `joinChunks` reads, so the memo's key can hold it. */
interface JoinInput {
  base: string
  minify: Bun.BuildConfig["minify"]
  /** The entry points of each load, as `startLoads` gives them. */
  loads: readonly (readonly string[])[]
  /** The chunks of the start in the order it runs them. */
  order: readonly string[]
  runs: readonly (readonly string[])[]
  /** The code of every chunk a load runs. */
  chunks: ReadonlyMap<string, string>
  /** The source map of every chunk of `runs`, in a build that writes them. */
  maps?: ReadonlyMap<string, string>
}

interface JoinedChunks {
  /** The runs that were joined, each into `start-<its place>.js`. */
  runs: readonly (readonly string[])[]
  /** The first chunk of the start with a top-level await. */
  waiting?: string
  /** Why the chunks must stay as they are. */
  refused?: string
  files: ReadonlyMap<string, string | Uint8Array>
}

const filesOf = (runs: JoinedChunks["runs"]) => new Map(runs.map((run, at) => [`./start-${at}.js`, run]))

/** One file with the code of `run`, Bun's own output for each chunk, under the names the other chunks import. */
async function joinRun(
  run: readonly string[],
  names: ReadonlyMap<string, readonly string[]>,
  { base, minify, chunks, maps }: JoinInput,
): Promise<{ code: string; map?: string }> {
  const lines = run.map((path) => {
    const exported = names.get(path)!
    return `${exported.length ? `export {${exported.join()}} from` : "import"} ${JSON.stringify(`${base}${path.slice(2)}`)};`
  })
  const inRun = new Set(run)
  const output = await Bun.build({
    entrypoints: [NAMESPACE],
    target: "browser",
    format: "esm",
    ...(minify === undefined ? {} : { minify }),
    sourcemap: maps ? "external" : "none",
    inputSourcemaps: maps !== undefined,
    plugins: [
      {
        name: NAMESPACE,
        setup(build) {
          build.onResolve({ filter: /.*/ }, ({ path, importer }) => {
            if (!importer) return { path, namespace: NAMESPACE }
            const chunk = path.startsWith(base) ? `./${path.slice(base.length)}` : path
            return inRun.has(chunk) ? { path: chunk, namespace: NAMESPACE } : { path, external: true }
          })
          build.onLoad({ filter: /.*/, namespace: NAMESPACE }, ({ path }) => {
            if (path === NAMESPACE) return { contents: lines.join("\n"), loader: "js" }
            const code = chunks.get(path)!
            if (!maps) return { contents: code, loader: "js" }
            return { contents: withInlineMap(code, JSON.parse(maps.get(path)!) as SourceMapV3), loader: "js" }
          })
        },
      },
    ],
  })
  const map = output.outputs.find(({ kind }) => kind === "sourcemap")
  return { code: await output.outputs[0]!.text(), ...(map ? { map: await map.text() } : {}) }
}

function joinedMetafile(metafile: Bun.BuildMetafile, runs: ReadonlyMap<string, readonly string[]>): JoinedStart {
  const joined = new Map([...runs].flatMap(([file, run]) => run.map((path) => [path, file] as const)))
  const importsFrom = (paths: readonly string[], file?: string) => {
    const seen = new Set<string>()
    return paths
      .flatMap((path) => metafile.outputs[path]!.imports)
      .map((entry) => ({ ...entry, path: joined.get(entry.path) ?? entry.path }))
      .filter(({ kind, path }) => path !== file && !seen.has(`${kind} ${path}`) && seen.add(`${kind} ${path}`))
  }
  const outputs: Outputs = {}
  for (const [path, output] of Object.entries(metafile.outputs))
    if (!joined.has(path)) outputs[path] = { ...output, imports: importsFrom([path]) }
  for (const [file, run] of runs)
    outputs[file] = {
      bytes: run.reduce((sum, path) => sum + metafile.outputs[path]!.bytes, 0),
      inputs: Object.assign({}, ...run.map((path) => metafile.outputs[path]!.inputs)),
      imports: importsFrom(run, file),
      exports: [],
    }
  return { metafile: { ...metafile, outputs }, joined }
}

interface JoinOptions extends StartGraph {
  outdir: string
  minify: Bun.BuildConfig["minify"]
  maps: boolean
  /** Where the joined files are looked up before the chunks are joined, and stored after. */
  memo?: ContentMemo
}

async function joinChunks(input: JoinInput): Promise<JoinedChunks> {
  const { base, loads, order, chunks } = input
  const [entry] = loads[0]!
  // What a chunk waits for at its top level may import a chunk that runs after it, and would then wait for the whole file.
  const first = order.findIndex((path) => path !== entry && new SourceTextModule(chunks.get(path)!).hasTopLevelAwait())
  const runs = first === -1 ? input.runs : input.runs.filter((run) => order.indexOf(run.at(-1)!) < first)
  const joined = { runs, ...(first === -1 ? {} : { waiting: order[first]! }) }
  if (!runs.length) return { ...joined, files: new Map() }
  const refuse = (refused: string): JoinedChunks => ({ ...joined, refused, files: new Map() })
  const parser = new Bun.Transpiler({ loader: "js" })
  const names = new Map(runs.flat().map((path) => [path, parser.scan(chunks.get(path)!).exports]))
  for (const run of runs) {
    const owner = new Map<string, string>()
    for (const path of run)
      for (const name of names.get(path)!) {
        if (owner.has(name)) return refuse(`: ${owner.get(name)} and ${path} both export ${name}`)
        owner.set(name, path)
      }
  }
  const files = await Promise.all(runs.map((run) => joinRun(run, names, input)))
  const runOf = filesOf(runs)

  const importsOf = (code: string) =>
    parser
      .scanImports(code)
      .flatMap(({ kind, path }) =>
        kind === "import-statement" ? [path.startsWith(base) ? `./${path.slice(base.length)}` : path] : [],
      )
  const links = new Map([...chunks].map(([path, code]) => [path, importsOf(code)]))
  const joinedLinks = new Map([...runOf.keys()].map((path, at) => [path, importsOf(files[at]!.code)]))
  const nameOf = new Map([...runOf].flatMap(([file, run]) => run.map((path) => [path, file] as const)))
  const joinedName = (path: string) => nameOf.get(path) ?? path
  for (const roots of loads) {
    const before = depthFirst(roots, (path) => links.get(path) ?? [])
    const after = depthFirst(roots, (path) => (joinedLinks.get(path) ?? links.get(path) ?? []).map(joinedName))
    if (after.flatMap((path) => runOf.get(path) ?? [path]).join() !== before.join())
      return refuse(`: a load of ${roots.at(-1)} would run them in another order`)
  }
  return {
    ...joined,
    files: new Map(
      files.flatMap(({ code, map }, at) => [
        [`start-${at}.js`, code] as const,
        ...(map === undefined ? [] : [[`start-${at}.js.map`, map] as const]),
      ]),
    ),
  }
}

/** `joinChunks`, or what an earlier build stored for the same input. */
async function joinOnce(input: JoinInput, memo: ContentMemo | undefined): Promise<JoinedChunks> {
  if (!memo) return joinChunks(input)
  const { chunks, maps, ...rest } = input
  const key = memoKey(
    JOIN_STEP,
    { ...rest, hamur: pkg.version, chunks: [...chunks.keys()], maps: maps && [...maps.keys()] },
    [...chunks.values(), ...(maps?.values() ?? [])],
  )
  const found = await memo.get(JOIN_STEP, key)
  if (found) {
    const [head, ...files] = found.parts
    const { names, ...joined } = JSON.parse(new TextDecoder().decode(head)) as Omit<JoinedChunks, "files"> & {
      names: string[]
    }
    return { ...joined, files: new Map(names.map((name, at) => [name, files[at]!])) }
  }
  const { files, ...joined } = await joinChunks(input)
  const encoder = new TextEncoder()
  await memo.set(JOIN_STEP, key, {
    parts: [
      encoder.encode(JSON.stringify({ ...joined, names: [...files.keys()] })),
      ...[...files.values()].map((text) => (typeof text === "string" ? encoder.encode(text) : text)),
    ],
  })
  return { ...joined, files }
}

/** The joined files by name and what they make of the metafile, with nothing written; a text says why there are none. */
async function prepareJoin(
  hamur: HamurContext,
  metafile: Metafile,
  { outdir, minify, maps, memo, ...graph }: JoinOptions,
): Promise<{ files: JoinedChunks["files"]; result: JoinedStart } | string> {
  const { outputs } = metafile
  const runs = startRuns(metafile, graph)
  if (!runs.length) return ": no two of them always load together"
  const loads = startLoads(metafile, graph)
  const textsOf = async (paths: readonly string[], suffix = "") =>
    new Map(
      await Promise.all(
        paths.map(async (path) => [path, await readFile(join(outdir, `${path}${suffix}`), "utf8")] as const),
      ),
    )
  const texts = await textsOf([...new Set(loads.flatMap((roots) => runOrder(outputs, roots)))])
  const joined = await joinOnce(
    {
      base: publicPath(hamur),
      minify,
      loads,
      order: runOrder(outputs, loads[1]!),
      runs,
      chunks: new Map([...texts].map(([path, text]) => [path, withoutTrailer(text)])),
      ...(maps ? { maps: await textsOf(runs.flat(), ".map") } : {}),
    },
    memo,
  )
  const { waiting, refused } = joined
  if (waiting) {
    const why = ` from ${waiting} on: it has a top-level await (${Object.keys(outputs[waiting]!.inputs).join(", ")})`
    if (!joined.runs.length) return why
    buildLogger("hamur").debug(`${NOT_JOINED}${why}`)
  }
  if (refused) return refused
  return { files: joined.files, result: joinedMetafile(metafile, filesOf(joined.runs)) }
}

/**
 * Joins chunks a page's start always loads into a few files. Bun gives a shared module a chunk for each set of pages that reach it,
 * though the start has loaded it before any page. Only Bun's finished files are read and written, so what the app's code and plugins
 * do is settled. Without a join they stay as they are, and the debug log says why; once the joined files are being written, an error
 * of the file system fails the build.
 */
export async function joinStart(hamur: HamurContext, metafile: Metafile, options: JoinOptions): Promise<JoinedStart> {
  const prepared = await prepareJoin(hamur, metafile, options).catch(
    (error: unknown) => `: ${error instanceof Error ? error.message : String(error)}`,
  )
  if (typeof prepared === "string") {
    buildLogger("hamur").debug(`${NOT_JOINED}${prepared}`)
    return { metafile, joined: new Map() }
  }
  const { files, result } = prepared
  const { outdir } = options
  await Promise.all([...files].map(([name, text]) => writeFile(join(outdir, name), text)))
  await Promise.all(
    [...result.joined.keys()].flatMap((path) => [
      rm(join(outdir, path), { force: true }),
      rm(join(outdir, `${path}.map`), { force: true }),
    ]),
  )
  return result
}
