import { SILENT, type StorageSteps } from "./cache-steps.ts"
import { perOwner } from "./in-flight.ts"
import { useStorage } from "./storage/index.ts"

/** Late calls of one mount from which on no other write starts there, so a storage that never ends its writes does not collect them. */
const MAX_LATE = 100

/** A write or removal of one key that its mount has not ended. */
export interface OpenWrite {
  key: string
  base: string
  /** A `copy` is of an entry read or made earlier, so a fill waits for it. */
  kind: "fill" | "copy" | "remove"
  /** A request stopped waiting for it. Until it ends, the key is a miss on that mount and no other write of it starts there. */
  late: boolean
  /** A removal that waits for the calls before it. */
  queued: boolean
  ended: Promise<unknown>
  held: Held | undefined
}

interface Held {
  byKey: Map<string, OpenWrite[]>
  late: Map<string, number>
}

/** Per owner: on Workers a promise of another request never settles here. */
const heldOf = perOwner((): Held => ({ byKey: new Map(), late: new Map() }))

/** The open writes of the keys `match` names on the mounts `bases`. */
export function openWrites(match: (key: string) => boolean, bases: string[]): OpenWrite[] {
  const found: OpenWrite[] = []
  for (const [key, writes] of heldOf()?.byKey ?? [])
    if (match(key)) found.push(...writes.filter(({ base }) => bases.includes(base)))
  return found
}

const openOf = (key: string, base: string): OpenWrite[] =>
  heldOf()
    ?.byKey.get(key)
    ?.filter((write) => write.base === base) ?? []

/** The open copies of `key`, which must land before a fill of it. */
export const openCopies = (key: string): OpenWrite[] =>
  heldOf()
    ?.byKey.get(key)
    ?.filter(({ kind }) => kind === "copy") ?? []

/** Whether the mount `base` has a write or removal of `key` that is late. */
export function isLate(key: string, base: string): boolean {
  const held = heldOf()
  return !!held?.late.size && held.byKey.get(key)?.some((write) => write.late && write.base === base) === true
}

/** Whether the mount `base` has a removal of `key` to come, which a rewrite of the entry read now would undo. */
export const isGoing = (key: string, base: string): boolean => openOf(key, base).some(({ kind }) => kind === "remove")

/** Calls `call`, a write or removal of `key`, and keeps it among the open ones until it ends. */
export function openWrite(
  key: string,
  base: string,
  kind: OpenWrite["kind"],
  call: () => Promise<unknown>,
  queued = false,
): OpenWrite {
  const held = heldOf()
  const write: OpenWrite = { key, base, kind, late: false, queued, ended: started(call), held }
  const writes = held?.byKey.get(key)
  if (writes) writes.push(write)
  else held?.byKey.set(key, [write])
  const close = () => closed(write)
  write.ended.then(close, close)
  return write
}

function started(call: () => Promise<unknown>): Promise<unknown> {
  try {
    return call()
  } catch (error) {
    return Promise.reject(error)
  }
}

function closed(write: OpenWrite): void {
  const { key, base, late, held } = write
  const left = held?.byKey.get(key)?.filter((other) => other !== write)
  if (left?.length) held!.byKey.set(key, left)
  else held?.byKey.delete(key)
  if (!late) return
  const count = held?.late.get(base) ?? 0
  if (count > 1) held!.late.set(base, count - 1)
  else held?.late.delete(base)
}

/** Takes the key as a miss on that mount until `write` ends. */
export function giveUp(write: OpenWrite): void {
  if (write.late) return
  write.late = true
  write.held?.late.set(write.base, (write.held.late.get(write.base) ?? 0) + 1)
}

export const writesEnded = (writes: OpenWrite[]) => Promise.allSettled(writes.map(({ ended }) => ended))

/** Waits for `writes` no longer than a cached answer may. */
export async function awaitWrites(writes: OpenWrite[], steps: StorageSteps): Promise<void> {
  await Promise.all(
    writes.map((write) => {
      if (write.late) return
      return steps
        .run(write.base, () => write.ended)
        .catch((error: unknown) => {
          // the error of the write itself is for whoever made it
          if (error === SILENT) giveUp(write)
        })
    }),
  )
}

/** A removal of `key` after the calls open there now. One that still waits for those is shared, so a key has two at most. */
export function openRemoval(key: string, base: string): OpenWrite {
  const earlier = openOf(key, base)
  const remove = () => useStorage(base).removeItem(key)
  if (!earlier.length) return openWrite(key, base, "remove", remove)
  const waiting = earlier.find(({ queued }) => queued)
  if (waiting) return waiting
  const removal = openWrite(
    key,
    base,
    "remove",
    async () => {
      await writesEnded(earlier)
      removal.queued = false
      await remove()
    },
    true,
  )
  return removal
}

/**
 * Makes a write or removal of `key` for a cached answer, which waits for it no longer than for any step. While an earlier one is
 * late none starts: that one may hold an older value, so what it leaves is removed once it ends.
 */
export async function store(
  write: Pick<OpenWrite, "key" | "base" | "kind">,
  steps: StorageSteps,
  call: () => Promise<unknown>,
  fail: (error: unknown) => void,
): Promise<void> {
  const { key, base, kind } = write
  let open: OpenWrite | undefined
  try {
    if (isLate(key, base)) {
      if (kind !== "copy" && openOf(key, base).some((other) => other.kind !== "remove")) {
        const removal = openRemoval(key, base)
        if (!removal.late) {
          giveUp(removal)
          removal.ended.catch(fail)
        }
      }
      throw SILENT
    }
    if (kind !== "remove" && (heldOf()?.late.get(base) ?? 0) >= MAX_LATE) throw SILENT
    await steps.run(base, () => (open = openWrite(key, base, kind, call)).ended)
  } catch (error) {
    if (error === SILENT && open) giveUp(open)
    fail(error)
  }
}
