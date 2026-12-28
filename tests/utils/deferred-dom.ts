// @ts-expect-error jsdom has no type declarations
import { JSDOM } from "jsdom"

/** Run the swap scripts in order against the parsed document. */
export function swapped(html: string, rootId: string): HTMLElement {
  const document: Document = new JSDOM(html).window.document
  const self: Record<string, unknown> = {}
  for (const script of document.querySelectorAll("script")) {
    const text = script.textContent ?? ""
    if (text.startsWith("self.__hamur_swap")) new Function("self", "document", text)(self, document)
  }
  return document.getElementById(rootId)!
}
