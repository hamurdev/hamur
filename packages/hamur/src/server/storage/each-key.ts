import { BATCH_CONCURRENCY, mapLimited } from "../../shared/map-limited.ts"

/** Cloudflare Workers lets six requests of one invocation wait for response headers at once and queues the others. */
const WORKERS_CONCURRENCY = 6

/** `work` on every key with `mapLimited`, for a driver that sends one request per key. */
export function eachKey<R>(keys: string[], work: (key: string) => Promise<R>): Promise<R[]> {
  const workers = globalThis.navigator?.userAgent === "Cloudflare-Workers"
  return mapLimited(keys, work, workers ? WORKERS_CONCURRENCY : BATCH_CONCURRENCY)
}

/** The keys `hasItem` finds, in their order. */
export async function presentKeys(keys: string[], hasItem: (key: string) => Promise<boolean>): Promise<string[]> {
  const present = await eachKey(keys, hasItem)
  return keys.filter((_, at) => present[at])
}
