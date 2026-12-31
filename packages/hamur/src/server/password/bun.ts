import type { PasswordBackend } from "./index.ts"
import node, { hashing } from "./node.ts"

const backend: PasswordBackend = {
  ...node,
  argon2id: {
    hash: (password) => hashing(() => Bun.password.hash(password, { algorithm: "argon2id" })),
    verify: (password, hash) => hashing(() => Bun.password.verify(password, hash, "argon2id")),
  },
}

export default backend
