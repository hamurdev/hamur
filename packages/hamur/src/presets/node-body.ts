import type { Writable } from "node:stream"
import { useLogger } from "../server/event.ts"

function writable(res: Writable): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      res.off("drain", done)
      res.off("close", done)
      resolve()
    }
    res.on("drain", done)
    res.on("close", done)
  })
}

/** Pump a Web body into a Node response or a refused upgrade's raw socket. */
export async function writeNodeBody(res: Writable, body: ReadableStream<Uint8Array>): Promise<void> {
  const reader = body.getReader()
  let settled = false
  const cancel = () => {
    if (settled) return
    settled = true
    void reader.cancel().catch(() => {})
  }
  const fail = (error: unknown) => {
    if (res.destroyed) return
    useLogger().child({ name: "hamur" }).error(error)
    cancel()
    res.destroy()
  }
  let blocked = res.writableNeedDrain
  let watching = false
  res.on("close", cancel)
  try {
    while (!res.destroyed) {
      if (blocked) {
        // A producer can fail while the client is stalled. No read is pending
        // then, and the socket may never emit drain. Observe closed only once.
        if (!watching) {
          watching = true
          void reader.closed.catch(fail)
        }
        await writable(res)
        if (res.destroyed) break
      }
      const { done, value } = await reader.read()
      if (done) {
        settled = true
        break
      }
      if (res.destroyed) break
      blocked = !res.write(value)
    }
    cancel()
  } catch (error) {
    fail(error)
  } finally {
    res.off("close", cancel)
    reader.releaseLock()
  }
}
