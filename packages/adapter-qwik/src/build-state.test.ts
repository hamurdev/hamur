import { expect, test } from "bun:test"
import {
  builtClient,
  builtPublicPath,
  stateOf,
  clientComponentsOf,
  freshState,
  mappingOf,
  pageFilesOf,
  releaseBuild,
  setClientComponents,
  setMapping,
  setPageFiles,
  setSourceDirs,
  sourceDirsOf,
} from "./build-state.ts"

test("closing one project releases its sources, components and manifest and leaves another project live", () => {
  const buildDir = "/project"
  freshState({ buildDir, target: "client", dev: false })
  const other = freshState({ buildDir: buildDir + "2", target: "client", dev: false })
  try {
    setPageFiles(buildDir, new Set(["page"]))
    setSourceDirs(buildDir, ["layer"])
    setMapping(buildDir, { manifestHash: "one", mapping: {} }, "/")
    setClientComponents(buildDir, () => [{ name: "Map", file: "map" }])
    releaseBuild(buildDir)
    expect(builtClient(buildDir)).toBeUndefined()
    expect(builtClient(buildDir + "2")).toBe(other)
    expect(pageFilesOf({ buildDir })).toBeUndefined()
    expect(clientComponentsOf(buildDir)).toEqual([])
    expect(mappingOf(buildDir)).toBeUndefined()
    expect(sourceDirsOf({ buildDir, rootDir: "/site" })).toEqual(["/site/app"])
  } finally {
    releaseBuild(buildDir + "2")
  }
})

test("refreshing one side preserves the others and a rescan stays visible until release", () => {
  const buildDir = "/rescan"
  const client = { buildDir, target: "client", dev: false } as const
  const server = { ...client, target: "server" } as const
  const dev = { ...client, dev: true }
  try {
    const built = stateOf(client)
    const rendered = stateOf(server)
    const previous = stateOf(dev)
    const components = [{ name: "Map", file: "map" }]
    setClientComponents(buildDir, () => components.slice())
    const manifest = { manifestHash: "one", mapping: {} }
    setMapping(buildDir, manifest, "/assets/")
    expect(clientComponentsOf(buildDir)).toEqual(components)
    components.push({ name: "Clock", file: "clock" })
    const current = freshState(dev)
    expect(current).not.toBe(previous)
    expect(stateOf(dev)).toBe(current)
    expect(stateOf(server)).toBe(rendered)
    expect(builtClient(buildDir)).toBe(built)
    expect(clientComponentsOf(buildDir)).toEqual(components)
    expect(mappingOf(buildDir)).toBe(manifest)
    expect(builtPublicPath(buildDir)).toBe("/assets/")
    releaseBuild(buildDir)
    releaseBuild(buildDir)
    expect(builtPublicPath(buildDir)).toBeUndefined()
    expect(stateOf(server)).not.toBe(rendered)
    expect(stateOf(dev)).not.toBe(current)
    expect(builtClient(buildDir)).toBeUndefined()
    expect(stateOf(client)).not.toBe(built)
  } finally {
    releaseBuild(buildDir)
  }
})
