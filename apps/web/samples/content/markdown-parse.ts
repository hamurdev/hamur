import { parseMarkdown, renderMarkdownAst } from "hamur/markdown"

const source = [
  "---",
  "title: Install",
  "---",
  "",
  "# Install",
  "",
  "## Requirements",
  "",
  "Bun 1.5.0 or newer.",
  "",
].join("\n")

export const document = await parseMarkdown(source, { file: "install.md" })

export const html = renderMarkdownAst(document.ast)
export const { title, readingTime, toc } = document

export const note = renderMarkdownAst(["hamur-slot", {}, ["p", { "data-hamur-edit": "body" }, "Hello"]]) // <p>Hello</p>

export const image = renderMarkdownAst(["img", { srcset: "/crop/50,80.png 1x, /crop/100,160.png 2x" }])

export const heading = renderMarkdownAst(["h2", { id: "setup" }, "Setup"])
