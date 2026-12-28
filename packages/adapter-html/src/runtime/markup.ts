const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }

export function escapeMarkup(value: unknown): string {
  return String(value).replace(/[&<>"]/g, (char) => ESCAPES[char]!)
}

export function attributeString(attributes: Array<[string, unknown]>): string {
  let out = ""
  for (const [name, value] of attributes) {
    if (value === undefined || value === null || value === false) continue
    out += value === true ? ` ${name}` : ` ${name}="${escapeMarkup(value)}"`
  }
  return out
}
