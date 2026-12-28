import { createAuthToken } from "@hamur/auth/server"

export function verificationToken(tenant: string, userId: string, email: string) {
  return createAuthToken(undefined, { tenant, purpose: "verify-email", data: { userId, email } })
}
