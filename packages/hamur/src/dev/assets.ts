import { matchesETag } from "../shared/validators.ts"
import { browserFile, checkBrowserFile, ImportGuardError } from "../build/import-guard.ts"
import { type AssetUrl, assetPlugin, devAssetUrl } from "../build/assets.ts"
import type { HamurContext } from "../build/context.ts"
import { queryPlugin } from "../build/query.ts"
import { wasmPlugin } from "../build/wasm.ts"
import { publicDirs } from "../build/layers.ts"
import { readModuleAsset } from "../kit/assets.ts"
import { publicFile } from "./public-guard.ts"
import { contentType, etagOf, servePublic } from "../shared/static.ts"

export interface DevAssets {
  has(pathname: string): boolean
  /** The asset URL of a file, recorded for `serve`; `hamur-query` and the core transform `hamur:asset-url` write through it. */
  url: AssetUrl
  /** `hamur-query`, registered first in the dev client build. */
  query: Bun.BunPlugin
  /** `hamur-query` of the SSR build, where `?worker` is a class that throws. */
  serverQuery: Bun.BunPlugin
  /** `hamur-wasm` of the dev client, after `query`: the asset URL compiled in the browser. */
  wasm: Bun.BunPlugin
  /** `hamur-wasm` of the SSR build, after `serverQuery`: the source file read from disk. */
  serverWasm: Bun.BunPlugin
  serverUrl: AssetUrl
  serverPlugin: Bun.BunPlugin
  plugin: Bun.BunPlugin
  public(request: Request): Promise<Response | undefined>
  /** Answers GET and HEAD of a URL the plugin recorded; undefined for any other request. */
  serve(request: Request): Promise<Response | undefined>
}

/** Bun's dev bundler names an imported file by a hash the SSR build cannot know, so both builds get this URL instead. */
export function createDevAssets(hamur: HamurContext): DevAssets {
  const folders = publicDirs(hamur.options)
  const files = new Map<string, () => Bun.BunFile>()
  const register =
    (target: "client" | "server"): AssetUrl =>
    async (checked, file = checked, context) => {
      const assetUrl = devAssetUrl(hamur, file)
      // The path a request for the URL has, which also encodes what the base URL leaves to the browser.
      files.set(new URL(assetUrl, "http://dev").pathname, () =>
        browserFile(checkBrowserFile(hamur, file, { target, ...context })),
      )
      return assetUrl
    }
  const url = register("client")
  const serverUrl = register("server")
  return {
    url,
    serverUrl,
    has: (path) => files.has(path),
    serverPlugin: assetPlugin(hamur, "hamur-dev-assets", serverUrl, "server", true),
    query: queryPlugin(hamur, url, "client"),
    serverQuery: queryPlugin(hamur, serverUrl, "server"),
    wasm: wasmPlugin(hamur, url, "client"),
    serverWasm: wasmPlugin(hamur, serverUrl, "server"),
    plugin: assetPlugin(hamur, "hamur-dev-assets", url, "client", true),
    public: (request) =>
      servePublic(request, {
        read: async (path) => (await publicFile(hamur.options, folders, path)) ?? (await readModuleAsset(hamur, path)),
        baseURL: hamur.options.app.baseURL,
      }).catch((error) => {
        if (!(error instanceof ImportGuardError)) throw error
        return new Response(request.method === "HEAD" ? null : error.message, { status: 403 })
      }),
    async serve(request) {
      if (request.method !== "GET" && request.method !== "HEAD") return undefined
      const path = new URL(request.url).pathname
      const found = files.get(path)
      if (!found) return undefined
      let file: Bun.BunFile
      try {
        file = found()
      } catch {
        return new Response("Not found", { status: 404 })
      }
      const info = await file.stat().catch(() => undefined)
      if (!info?.isFile()) return new Response("Not found", { status: 404 })
      const etag = etagOf({ size: info.size, mtimeMs: info.mtimeMs })
      const headers = new Headers({ "cache-control": "no-cache", etag })
      if (matchesETag(request.headers.get("if-none-match"), etag)) return new Response(null, { status: 304, headers })
      headers.set("content-type", contentType(path))
      headers.set("content-length", String(info.size))
      return new Response(request.method === "HEAD" ? null : file, { headers })
    },
  }
}
