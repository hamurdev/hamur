import { std } from "hamur/server"
import { normalizeEmail } from "./users.ts"

export const emailField = std.string({ min: 1, max: 254 })
export const emailInput = std.object({ email: emailField })

// Limits run before input validation.
export function emailKey(input: unknown): string {
  const email = (input as { email?: unknown } | null)?.email
  return typeof email === "string" ? normalizeEmail(email) : ""
}
