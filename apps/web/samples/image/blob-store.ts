import { useBlob } from "@hamur/blob/server"
import type { ImageBlobStore } from "@hamur/image"
import { useSiteConfig } from "hamur/server"

export default {
  allow: (key, event) => `${useSiteConfig(event).tenant}/avatars/${key}`,
  // The endpoint allows ten seconds for get and reading the blob together.
  get: (pathname) => useBlob().get(pathname),
} satisfies ImageBlobStore
