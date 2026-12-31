import { DiagnosticError } from "../../../shared/diagnostic-link.ts"
import { HAMUR_E2173 } from "../../../shared/diagnostics/texts/server.ts"
import { stringifyBuiltIn } from "../../../shared/stringify.ts"
import type { CacheEntry, CachedResponse } from "../../cache.ts"
import { MemoryCacheIndex } from "../../cache-generation.ts"
import { evictsEntries, inProcessLease, leasedDriver, namedDriver, type StorageDriver } from "../index.ts"
import { underPrefix } from "../keys.ts"

export type MemoryResponse = CacheEntry<CachedResponse> & { memoryGeneration?: number }

interface ResponseRecord {
  entry: MemoryResponse
  byteLength: number
}

interface Entry {
  value: Uint8Array | ResponseRecord
  expires?: number
  mtime: number
}

interface TagRecord {
  value: Uint8Array | number
  expires?: number
  mtime: number
}

export interface MemoryDriverOptions {
  /** Most entries held; a write past it drops the least recently written entries. No cap by default. */
  max?: number
  /** Most bytes held across all values; a write past it drops the least recently written entries, and a larger value is not stored. No cap by default. */
  maxBytes?: number
}

export interface MemoryDriver extends StorageDriver {
  /** Entries held, expired ones not yet dropped included. */
  readonly size: number
  /** Sum of the stored values' `byteLength`. */
  readonly bytes: number
  /** The `maxBytes` option, `undefined` without a cap. */
  readonly maxBytes: number | undefined
}

const SWEEP_INTERVAL_MS = 60_000
/** A number the serializer wrote as an integer. */
const INTEGER = /^-?(?:0|[1-9][0-9]*)$/
/** The two versions of a tag and the time of its last revalidation. */
const TAG_KEY = /^tags:[0-9a-f]{64}(?::stale|:at)?$/
const encoder = new TextEncoder()
const decoder = new TextDecoder()

/**
 * `Map` + TTL timestamps; values are copied in and out so callers cannot change what is stored. A write drops every
 * expired entry when 60 s passed since the last sweep, and keeps at most `max` entries and `maxBytes` bytes, oldest write
 * first.
 */
export function memoryDriver(options: MemoryDriverOptions = {}): MemoryDriver {
  return memoryStore(options).driver
}

function raw(value: ResponseRecord | number): Uint8Array {
  return encoder.encode(typeof value === "number" ? String(value) : stringifyBuiltIn(value.entry))
}

/** The safe integer that `bytes` spell, else `undefined`. */
function integer(bytes: Uint8Array): number | undefined {
  const text = decoder.decode(bytes)
  return INTEGER.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : undefined
}

/**
 * At most `max` tag records in two halves. A record written or read since the halves last changed places is in `recent`; when that
 * is full it becomes `older`, and what `older` held is dropped. So a record survives while it is read, and a read in `recent` writes nothing.
 */
class TagRecords {
  /** The highest version dropped: a version made again starts past it, so it never equals one that an entry still holds. */
  lostVersion = -Infinity
  /** The latest revalidation time dropped, which stands for every one that is missing. */
  lostTime = -Infinity
  private recent = new Map<string, TagRecord>()
  private older = new Map<string, TagRecord>()
  private readonly max: number

  constructor(max: number) {
    this.max = max
  }

  owns(key: string): boolean {
    return key.startsWith("tags:") && TAG_KEY.test(key)
  }

  get(key: string): TagRecord | undefined {
    const recent = this.recent.get(key)
    if (recent) return recent
    const record = this.older.get(key)
    if (record) this.set(key, record)
    return record
  }

  set(key: string, record: TagRecord): void {
    this.older.delete(key)
    this.recent.set(key, record)
    if (this.recent.size * 2 < this.max) return
    for (const [lost, { value }] of this.older) this.lose(lost, value)
    this.older = this.recent
    this.recent = new Map()
  }

  drop(key: string): void {
    const record = this.recent.get(key) ?? this.older.get(key)
    if (!record) return
    this.lose(key, record.value)
    this.recent.delete(key)
    this.older.delete(key)
  }

  keys(prefix: string): string[] {
    if (prefix && !prefix.startsWith("tags")) return []
    return [...this.older.keys(), ...this.recent.keys()].filter((key) => underPrefix(key, prefix))
  }

  private lose(key: string, value: TagRecord["value"]): void {
    if (typeof value !== "number") return
    if (key.endsWith(":at")) this.lostTime = Math.max(this.lostTime, value)
    else this.lostVersion = Math.max(this.lostVersion, value)
  }
}

function snapshot(entry: MemoryResponse): ResponseRecord {
  const { value, tags, life } = entry
  // Charge the owned buffer, two bytes per code unit and space for the fixed fields and tuple slots.
  let byteLength = value.body.byteLength + 256 + value.statusText.length * 2
  for (const [name, text] of value.headers) byteLength += 96 + (name.length + text.length) * 2
  if (tags) for (const [tag] of tags) byteLength += 96 + tag.length * 2
  if (life) byteLength += 64
  return { entry: copyResponse(entry), byteLength }
}

/** The miss and each hit can expose their bytes through the held response body. */
function copyResponse(entry: MemoryResponse): MemoryResponse {
  const { value, tags, life } = entry
  const copy = { ...entry, value: { ...value, body: new Uint8Array(value.body) } }
  copy.value.headers = value.headers.map(([name, text]) => [name, text])
  if (tags) copy.tags = tags.map(([tag, expire, stale]) => [tag, expire, stale])
  if (life) copy.life = [...life]
  return copy
}

/**
 * Only the implicit mount keeps the private operations. Driver calls always copy bytes out. With `maxTagRecords` the tag index is
 * held beside the entries, outside `max` and `maxBytes`, and keeps at most that many records.
 */
export function memoryStore(options: MemoryDriverOptions, maxTagRecords?: number) {
  const max = options?.max
  if (max !== undefined && (!Number.isInteger(max) || max < 1))
    throw new DiagnosticError(HAMUR_E2173, { driver: "memory", option: "max", kind: "a positive integer" })
  const maxBytes = options?.maxBytes
  if (maxBytes !== undefined && (!Number.isInteger(maxBytes) || maxBytes < 1))
    throw new DiagnosticError(HAMUR_E2173, { driver: "memory", option: "maxBytes", kind: "a positive integer" })
  const entries = new Map<string, Entry>()
  const tags = maxTagRecords === undefined ? undefined : new TagRecords(maxTagRecords)
  const caches = new MemoryCacheIndex()
  let bytes = 0
  const drop = (key: string) => {
    if (tags?.owns(key)) return tags.drop(key)
    const entry = entries.get(key)
    if (!entry) return
    bytes -= entry.value.byteLength
    entries.delete(key)
    caches.drop(key)
  }
  let swept = Date.now()
  const live = (key: string): Entry | TagRecord | undefined => {
    const entry = tags?.owns(key) ? tags.get(key) : entries.get(key)
    if (entry?.expires !== undefined && entry.expires <= Date.now()) {
      drop(key)
      return undefined
    }
    return entry
  }
  const keys = (prefix: string) => [
    ...[...entries.keys()].filter((key) => underPrefix(key, prefix) && live(key)),
    ...(tags?.keys(prefix) ?? []),
  ]
  const sweep = () => {
    const now = Date.now()
    if (now - swept < SWEEP_INTERVAL_MS) return
    swept = now
    for (const [key, entry] of entries) if (entry.expires !== undefined && entry.expires <= now) drop(key)
  }
  const store = (key: string, value: Entry["value"], expires: number | undefined) => {
    sweep()
    if (tags?.owns(key)) {
      const record = value instanceof Uint8Array ? (integer(value) ?? value) : raw(value)
      return tags.set(key, { value: record, expires, mtime: Date.now() })
    }
    if (maxBytes !== undefined && value.byteLength > maxBytes) return drop(key)
    // Retain before dropping the old copy so a rewrite keeps its expiration generation.
    caches.add(key)
    drop(key)
    entries.set(key, { value, expires, mtime: Date.now() })
    bytes += value.byteLength
    for (const oldest of entries.keys()) {
      if ((max === undefined || entries.size <= max) && (maxBytes === undefined || bytes <= maxBytes)) break
      drop(oldest)
    }
  }
  const driver: MemoryDriver = namedDriver("memory", {
    get size() {
      return entries.size
    },
    get bytes() {
      return bytes
    },
    get maxBytes() {
      return maxBytes
    },
    async getItem(key) {
      const entry = live(key)
      if (!entry && tags && tags.lostTime > 0 && key.endsWith(":at") && tags.owns(key)) return raw(tags.lostTime)
      return entry && (entry.value instanceof Uint8Array ? entry.value.slice() : raw(entry.value))
    },
    async setItem(key, value, expires) {
      // `slice()` of a Node `Buffer` shares its memory; the constructor copies.
      store(key, new Uint8Array(value), expires)
    },
    async hasItem(key) {
      return live(key) !== undefined
    },
    async removeItem(key) {
      drop(key)
    },
    async getKeys(prefix) {
      return keys(prefix)
    },
    async clear(prefix) {
      for (const key of [...entries.keys()]) if (underPrefix(key, prefix)) drop(key)
      for (const key of tags?.keys(prefix) ?? []) drop(key)
    },
    async getMeta(key) {
      const entry = live(key)
      if (!entry) return undefined
      return {
        mtime: new Date(entry.mtime),
        size: entry.value instanceof Uint8Array ? entry.value.byteLength : raw(entry.value).byteLength,
        ...(entry.expires === undefined ? {} : { expires: entry.expires }),
      }
    },
    async increment(key, by, expires) {
      const entry = live(key)
      const value = entry?.value
      const current = value instanceof Uint8Array ? integer(value) : (value ?? 0)
      if (typeof current !== "number") return undefined
      const next = !entry && tags?.owns(key) ? Math.max(by, tags.lostVersion + 1) : current + by
      if (!Number.isSafeInteger(next)) return undefined
      store(key, encoder.encode(String(next)), entry ? entry.expires : expires)
      return next
    },
  })
  return {
    driver:
      max === undefined && maxBytes === undefined
        ? leasedDriver(driver, inProcessLease(driver))
        : evictsEntries(driver),
    async write(key: string, entry: MemoryResponse, expires: number | undefined) {
      store(key, snapshot(entry), expires)
    },
    read(key: string) {
      const entry = live(key)
      if (!entry) return undefined
      if (typeof entry.value === "number") return entry.value
      if (!(entry.value instanceof Uint8Array)) return copyResponse(entry.value.entry)
      // Only canonical integers can skip the payload decoder. A raw write may contain any payload.
      if (entry.value.byteLength > 17) return null
      return integer(entry.value) ?? null
    },
  }
}

export default memoryDriver
