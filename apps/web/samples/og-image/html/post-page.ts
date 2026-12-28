import { defineOgImage } from "@hamur/og-image/html"

export default function Post(): string {
  // On /index the runtime image ends in index.<v>.page.png on a PNG preset.
  defineOgImage({ props: { title: "Hello", description: "A first post" }, alt: "Hello, a first post" })
  return "<article><h1>Hello</h1></article>"
}
