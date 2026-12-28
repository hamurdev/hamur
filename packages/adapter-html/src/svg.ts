import { join } from "node:path"
import { svgCode, type SvgCode, type SvgNode, type SvgSource, type SvgValue } from "hamur/adapter"
import { escapeMarkup } from "./runtime/markup.ts"

const MARKUP = join(import.meta.dir, "runtime/markup.ts")
const SVG_ID = join(import.meta.dir, "runtime/svg-id.ts")
const literal = (text: string) => text.replace(/[\\`]|\$\{/g, (found) => `\\${found}`)

const valueMarkup = (value: SvgValue): string =>
  typeof value === "string"
    ? literal(escapeMarkup(value))
    : value
        .map((part) =>
          typeof part === "string" ? literal(escapeMarkup(part)) : `\${uid}-${literal(escapeMarkup(part.id))}`,
        )
        .join("")

function nodeMarkup(code: SvgCode, node: SvgNode): string {
  if (typeof node === "string" || Array.isArray(node)) return valueMarkup(node)
  const attributes = Object.entries(code.attrs(node))
    .map(([name, value]) => ` ${name}="${valueMarkup(value)}"`)
    .join("")
  return `<${node.tag}${attributes}>${node.children.map((child) => nodeMarkup(code, child)).join("")}</${node.tag}>`
}

function module(svg: SvgSource): { contents: string; extension: string } {
  const code = svgCode(svg, { title: "title", props: "rest" })
  const hidden = code.hidden ? `${code.hidden} ? { "aria-hidden": "true" } : {}` : "{}"
  const contents = `import { svgInstanceId } from ${JSON.stringify(SVG_ID)};
import { attributeString, escapeMarkup } from ${JSON.stringify(MARKUP)};

export default function SvgComponent(props = {}) {
  const { title, ...rest } = props;
  const uid = svgInstanceId();
  const attributes = {
    ...${code.props(svg.attrs)},
    ...(${hidden}),
    ...rest,
  };
  const out = attributeString(Object.entries(attributes));
  return \`<svg\${out}>\${title == null ? "" : \`<title>\${escapeMarkup(title)}</title>\`}\` + \`${svg.children.map((child) => nodeMarkup(code, child)).join("")}\` + "</svg>";
}
`
  return { contents, extension: ".js" }
}

export const svgComponent = {
  types: `(props?: Record<string, string | number | boolean> & { title?: string }) => string`,
  module,
}
