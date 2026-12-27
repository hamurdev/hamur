import { join } from "node:path"
import type { AdapterBuildContext } from "hamur/adapter"
import type { QwikSymbolManifest } from "./manifest.ts"

/** A segment module the optimizer step emitted for the client build, kept in memory under its absolute path. */
export interface Segment {
  code: string
  /** `s_<hash>`, the name the segment's chunk exports. */
  symbol: string
  /** The file it came from, relative to the root, for errors. */
  origin: string
  /** The absolute path of the file it came from, as the build named it. */
  file: string
  /** The optimizer's `SegmentAnalysis.ctxKind`, `ctxName` and `parent` (the `name` of the segment it was cut from, `null` for the file). */
  ctxKind: "eventHandler" | "function"
  ctxName: string
  parent: string | null
}

export interface BuildState {
  segments: Map<string, Segment>
  /** The optimizer's module of each file it split, by absolute path: the `qrl` of each segment and the export that holds it. */
  files: Map<string, string>
}

type Side = Pick<AdapterBuildContext, "buildDir" | "target" | "dev">

type Targets = Partial<Record<Side["target"], BuildState>>
type ComponentReader = () => Array<{ name: string; file: string }>

interface Project {
  dev: Targets
  build: Targets
  mapping?: { manifest: QwikSymbolManifest; publicPath: string }
  sourceDirs?: string[]
  clientComponents?: ComponentReader
  pageFiles?: ReadonlySet<string>
}

const projects = new Map<string, Project>()

function project(buildDir: string): Project {
  let current = projects.get(buildDir)
  if (!current) {
    current = { dev: {}, build: {} }
    projects.set(buildDir, current)
  }
  return current
}

function targets({ buildDir, dev }: Side): Targets {
  const current = project(buildDir)
  return dev ? current.dev : current.build
}

/** A new table for one build side; `plugins(ctx)` starts each build with it. */
export function freshState(ctx: Side): BuildState {
  const state: BuildState = { segments: new Map(), files: new Map() }
  targets(ctx)[ctx.target] = state
  return state
}

export function stateOf(ctx: Side): BuildState {
  return targets(ctx)[ctx.target] ?? freshState(ctx)
}

export const builtClient = (buildDir: string): BuildState | undefined => projects.get(buildDir)?.build.client

export function setMapping(buildDir: string, manifest: QwikSymbolManifest, publicPath: string): void {
  project(buildDir).mapping = { manifest, publicPath }
}

export const mappingOf = (buildDir: string): QwikSymbolManifest | undefined =>
  projects.get(buildDir)?.mapping?.manifest

export const builtPublicPath = (buildDir: string): string | undefined => projects.get(buildDir)?.mapping?.publicPath

/** The app's and every layer's `srcDir`, recorded by `modules:done`. */
export function setSourceDirs(buildDir: string, dirs: string[]): void {
  project(buildDir).sourceDirs = dirs
}

export const sourceDirsOf = (ctx: Pick<AdapterBuildContext, "buildDir" | "rootDir">): string[] =>
  projects.get(ctx.buildDir)?.sourceDirs ?? [join(ctx.rootDir, "app")]

/** Where the client-only components of the app are read from, recorded by `modules:done`; a rescan in `hamur dev` shows in the next read. */
export function setClientComponents(buildDir: string, read: ComponentReader): void {
  project(buildDir).clientComponents = read
}

export function clientComponentsOf(buildDir: string): Array<{ name: string; file: string }> {
  const read = projects.get(buildDir)?.clientComponents
  return read?.() ?? []
}

/** The files of the route table, recorded by `pages:extend` on the first scan and on each rescan of `hamur dev`. */
export function setPageFiles(buildDir: string, files: ReadonlySet<string>): void {
  project(buildDir).pageFiles = files
}

export const pageFilesOf = (ctx: Pick<AdapterBuildContext, "buildDir">): ReadonlySet<string> | undefined =>
  projects.get(ctx.buildDir)?.pageFiles

/** The client and server share the directory through the last build step, or until the dev server closes. */
export function releaseBuild(buildDir: string): void {
  projects.delete(buildDir)
}
