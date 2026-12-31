import { scrypt as nativeScrypt } from "node:crypto"
import { availableParallelism } from "node:os"
import type { PasswordBackend } from "./index.ts"
import { limitWork } from "./limit.ts"
import { scrypt } from "./scrypt.ts"
import subtle from "./subtle.ts"

/**
 * How many hashes may run at once: one thread of the runtime's pool stays free for what else runs there (sealed cookies, files,
 * DNS), and no more hashes than CPUs. The pool has `UV_THREADPOOL_SIZE` threads, by default 4 on Node and one per CPU but at least 2
 * on Bun, which reads the variable from 2 up only.
 */
export function hashesAtOnce(poolSize: string | undefined, cpus: number, onBun: boolean): number {
  const asked = Number.parseInt(poolSize ?? (onBun ? "" : "4"), 10) || 0
  const threads = onBun && asked < 2 ? cpus : asked
  return Math.max(1, Math.min(threads - 1, cpus))
}

/** One queue for every algorithm, since they share the pool. */
export const hashing = limitWork(
  hashesAtOnce(process.env.UV_THREADPOOL_SIZE, availableParallelism(), "bun" in process.versions),
)

const backend: PasswordBackend = {
  ...subtle,
  pbkdf2: (...args) => hashing(() => subtle.pbkdf2(...args)),
  scrypt: (password, salt, n, r, p, length) =>
    hashing(() => {
      // OpenSSL and BoringSSL refuse n ≥ 2^(16·r), which a stored string may still hold.
      if (r === 1 && n >= 2 ** 16) return scrypt(password, salt, n, r, p, length)
      return new Promise<Uint8Array>((resolve, reject) =>
        nativeScrypt(password, salt, length, { N: n, r, p, maxmem: 2 * subtle.scryptMemory }, (error, key) =>
          error ? reject(error) : resolve(key),
        ),
      )
    }),
}

export default backend
