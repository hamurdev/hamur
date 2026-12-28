const HTML: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }

export function escapeHtml(value: string): string {
  if (value.search(/[&<>"']/) === -1) return value
  return value.replace(/[&<>"']/g, (char) => HTML[char]!)
}

export { jsonForScript } from "./json-for-script.ts"

/** `<!--` becomes `\u003C!--`, which reads the same inside JS and JSON strings, so a script body cannot enter the parser's double-escaped state. */
export function escapeInlineScript(source: string): string {
  return source.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "\\u003C!--")
}

export function escapeInlineStyle(source: string): string {
  return source.replace(/<\/(style)/gi, "<\\/$1")
}

export function escapeInlineNoscript(source: string): string {
  return source.replace(/<\/(noscript)/gi, "&lt;/$1")
}
