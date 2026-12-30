import { useDatabase, type Row } from "@hamur/db/server"
import { normalizeEmail } from "./utils/email.ts"

export type Account = Row<"users">

export async function findByEmail(email: string) {
  const address = normalizeEmail(email)
  const account = await useDatabase().first<Account>`select * from users where email = ${address}`
  return account && normalizeEmail(account.email) === address ? account : undefined
}

/** The new account, or `undefined` when the address has one already. */
export async function createAccount(
  name: string,
  email: string,
  passwordHash: string,
): Promise<{ id: string; name: string; email: string } | undefined> {
  const account = { id: crypto.randomUUID(), name, email: normalizeEmail(email) }
  const { changes } = await useDatabase()
    .run`insert into users (id, name, email, password_hash, created_at) values (${account.id}, ${account.name}, ${account.email}, ${passwordHash}, ${new Date().toISOString()}) on conflict (email) do nothing`
  return changes ? account : undefined
}
