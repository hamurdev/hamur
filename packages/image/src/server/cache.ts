import type { ImageCache } from "./endpoint.ts"

/** The first 14 digest bits select one of 16,384 slots in each namespace. */
function slot(key: string) {
  const start = key.lastIndexOf(":") + 1
  return key.slice(0, start) + (parseInt(key.slice(start, start + 4), 16) >>> 2)
}

/** The logical key, length and payload are one atomic write across workers. */
export function slotCache(storage: ImageCache): ImageCache {
  const encoder = new TextEncoder()
  return {
    async getItemRaw(key) {
      const record = await storage.getItemRaw(slot(key))
      const id = encoder.encode(key)
      const start = id.length + 4
      if (!record || record.length <= start || !id.every((byte, i) => record[i] === byte)) return undefined
      const length = new DataView(record.buffer, record.byteOffset + id.length, 4).getUint32(0)
      return length === record.length - start ? record.subarray(start) : undefined
    },
    async setItemRaw(key, value, options) {
      if (value.length > (key.startsWith("image:") ? 4 * 1024 * 1024 : 8192)) return
      const id = encoder.encode(key)
      const record = new Uint8Array(id.length + 4 + value.length)
      record.set(id)
      new DataView(record.buffer).setUint32(id.length, value.length)
      record.set(value, id.length + 4)
      await storage.setItemRaw(slot(key), record, options)
    },
  }
}
