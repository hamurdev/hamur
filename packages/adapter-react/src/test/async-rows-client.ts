// Run by async-data.test.ts in its own process: React's client renders into a stub container, which needs a `window`; prints JSON.
export {}
const noop = () => {}
Object.assign(globalThis, {
  window: { event: undefined, HTMLIFrameElement: class {}, document: { activeElement: null, body: null } },
  // A browser has none, so React's scheduler posts messages there.
  setImmediate: undefined,
})
const { Suspense, createElement, useEffect } = await import("react")
const { createRoot } = await import("react-dom/client")
const { createAppContext, createAsyncData, createHead, createState } = await import("hamur/adapter")
const { AppContextContext } = await import("../context.ts")
const { useAsyncData } = await import("../index.ts")

const errors: string[] = []
console.error = (...args: unknown[]) => void errors.push(args.map(String).join(" "))
const app = createAppContext({
  state: createState(),
  asyncData: createAsyncData(),
  config: { public: {} },
  head: createHead(),
})
const container = {
  nodeType: 1,
  tagName: "DIV",
  nodeName: "DIV",
  namespaceURI: "http://www.w3.org/1999/xhtml",
  ownerDocument: { nodeType: 9, addEventListener: noop, removeEventListener: noop },
  addEventListener: noop,
  removeEventListener: noop,
  firstChild: null,
  childNodes: [],
}
const root = createRoot(container as never, { onUncaughtError: (error) => void errors.push(String(error)) })
const show = (node: unknown) => root.render(createElement(AppContextContext.Provider, { value: app }, node as never))
const until = async (ok: () => boolean) => {
  for (const end = performance.now() + 5000; !ok(); await new Promise((resolve) => setTimeout(resolve, 1)))
    if (performance.now() > end) return false
  return true
}

let renders = 0
const shown = new Map<string, unknown>()
type Run = () => Promise<unknown>
let cost = 0
function Row({ id, run, then }: { id: string; run: Run; then?: Run }) {
  renders++
  // Long enough for React to render the rows in several tasks.
  for (const end = performance.now() + cost; performance.now() < end;);
  const first = useAsyncData(id, run)
  const second = useAsyncData(`${id}:${String(first.data)}`, then ?? (() => Promise.resolve("")))
  useEffect(() => void shown.set(id, first.error?.message ?? (then ? second.data : first.data)))
  return null
}
const value = (id: string) => () => Promise.resolve(id)
const later = (id: string, ms: number) => () => new Promise((resolve) => setTimeout(resolve, ms, id))
const never = () => new Promise(() => {})
const rows = (page: string, count: number, run: (id: string, i: number) => Run) =>
  Array.from({ length: count }, (_, i) => createElement(Row, { key: page + i, id: page + i, run: run(page + i, i) }))

async function page(name: string, count: number, node: unknown) {
  renders = 0
  shown.clear()
  show(node)
  await until(() => shown.size === count)
  return { shown: shown.size, renders, last: shown.get(name + (count - 1)) }
}

cost = 0.2
const instant = await page("i", 150, rows("i", 150, value))
const timed = await page(
  "t",
  150,
  rows("t", 150, (id) => later(id, 5)),
)
cost = 0
const apart = await page(
  "a",
  120,
  rows("a", 120, (id, i) => later(id, i * 20)),
)
await page("f", 3, [
  ...rows("f", 2, value),
  createElement(Row, { key: "f2", id: "f2", run: () => Promise.reject(new Error("f2 failed")) }),
])
const failed = [...shown].sort()
const chain = await page(
  "c",
  20,
  Array.from({ length: 20 }, (_, i) =>
    createElement(Row, { key: "c" + i, id: "c" + i, run: later("a", 2), then: later("b" + i, 2) }),
  ),
)
const behind = await page("b", 3, [
  ...rows("b", 3, (id) => later(id, 5)),
  createElement(Suspense, { key: "s", fallback: null }, createElement(Row, { id: "never", run: never })),
])
renders = 0
shown.clear()
show([
  createElement(Row, { key: "x", id: "x", run: value("x") }),
  createElement(Row, { key: "y", id: "y", run: never }),
])
await new Promise((resolve) => setTimeout(resolve, 60))
const held = shown.size
const after = await page(
  "n",
  2,
  rows("n", 2, (id) => later(id, 5)),
)
root.unmount()
console.log(JSON.stringify({ instant, timed, apart, failed, chain, behind, held, after, errors }))
// React's scheduler keeps its message port open.
process.exit()
