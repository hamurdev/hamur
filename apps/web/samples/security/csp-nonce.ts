import { createNonce, defineMiddleware, setHeader } from "hamur/server"

export const csp = defineMiddleware(({ event }) => {
  // File cache rules apply only to published files. Azure warns if a group exceeds its config budget.
  // Hamur sets Cache-Control to no-store and removes CDN cache headers for this document.
  const nonce = createNonce()
  event.context.nonce = nonce
  setHeader(event, "content-security-policy", `script-src 'nonce-${nonce}' 'strict-dynamic'`)
})
