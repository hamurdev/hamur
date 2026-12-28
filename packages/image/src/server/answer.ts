/// <reference path="../env.d.ts" />
import endpoint, { stores, useBlob } from "#hamur/image/endpoint"
import options from "#hamur/image/options"
import sources from "#hamur/image/sources"
import { readAsset, useLogger, useStorage, type HamurEvent } from "hamur/server"
import { requireFileAccess, storageMountDriver } from "hamur/server/internal"
import { slotCache } from "./cache.ts"
import { createImageEndpoint, readFromDirs } from "./endpoint.ts"

const bytesOf = async (response: Response): Promise<Uint8Array | undefined> =>
  response.ok ? new Uint8Array(await response.arrayBuffer()) : undefined
const readPublic = async (path: string) =>
  bytesOf(await readAsset(`${options.baseURL}${path.split("/").map(encodeURIComponent).join("/")}`))

const answer = createImageEndpoint({
  options,
  sources,
  endpoint,
  readSource: endpoint.dev
    ? readFromDirs(endpoint.dirs)
    : endpoint.assets
      ? (path) => useStorage("assets:image").getItemRaw(path.split("/").join(":"))
      : readPublic,
  readAsset: readPublic,
  ...(useBlob === undefined ? {} : { blob: useBlob() }),
  stores,
  async cache() {
    const storage = useStorage("cache")
    return (await storageMountDriver("cache"))?.evicts ? storage : slotCache(storage)
  },
  warn: (message) => useLogger().warn(message),
})

/** The endpoint's answer to `event`, for a door with the route of `image.endpoint.path`. */
export const answerImage = (event: HamurEvent): Promise<Response> =>
  answer(event.request, (path) => requireFileAccess(event, path), event)
