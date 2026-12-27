import type { TableMatch } from "../routes.ts"
import { pageParamNames } from "../../router/pattern.ts"

/** `match` holds a route with `fixedParams: "document"` whose params are not those of `opened`, the page the server answered this document for. */
export function opensDocument(match: TableMatch, opened?: TableMatch): boolean {
  return match.chain.some(
    (record) =>
      record.fixedParams === "document" &&
      !(
        opened?.chain.some(({ name }) => name === record.name) &&
        pageParamNames(record.path).every(
          (name) => JSON.stringify(opened.params[name]) === JSON.stringify(match.params[name]),
        )
      ),
  )
}
