import { exportsOf, sourceFile } from "./engine.ts"
import { declarationAt } from "./source.ts"
import { GROUP, lift, rawEndpoint, routeOf } from "./endpoint.ts"
import { capital, code, convention, configKeys, exported, importedFrom, imports } from "./rows.ts"
import { browserReason, HANDLER_ADDRESS, HANDLER_ON_SERVER } from "./load-body.ts"
import { pageRead } from "./page-read.ts"
import type { FixResult, MigrationRow, MigrationSource, SourceFile } from "./types.ts"

const SVELTE = "@hamur/adapter-svelte"
const APP = "hamur/app"
const SERVER = "hamur/server"
const SPECIFIERS =
  /^(?:@sveltejs\/[^/]+|\$app\/[^/]+|\$app\/env\/(?:private|public)|@sveltejs\/kit\/(?:env|params|vite)|#lib(?:\/.*)?|\.\/\$types(?:\.js)?|\$env\/[^/]+\/[^/]+|\$lib(?:\/.*)?|\$service-worker)$/
const OWNED = /^(?:@sveltejs\/kit|\$app|\$env|\$lib|\$service-worker)(?:\/|$)|\/\$types$/

/** The glob at the root of `src/routes/` and below it, so a file in a folder and a file at the root both match. */
const routes = (
  name: string,
  hamur: string,
  note: string,
  options: { to?: string; transform?: string } = {},
): MigrationRow[] => [
  convention(`src/routes/${name}`, hamur, note, options),
  convention(`src/routes/**/${name}`, hamur, note, options),
]

/** Why the `load` of `+page.ts`, which ran in the browser too, cannot run on the server alone. */
function universalReason(source: string, masked: string): string | undefined {
  const browser = browserReason(masked)
  if (browser) return `${browser}; read that data in the page with \`useAsyncData\` and \`server: false\``
  const unclear = [...masked.matchAll(/(?<![\w$.])(?:fetch|new\s+Request)(?![\w$])/g)].some(
    ({ index, 0: name }) => !/^\s*\(\s*["'`][a-z][a-z\d+.-]*:/i.test(source.slice(index + name.length)),
  )
  return unclear
    ? "it fetches an address that is not written as an absolute one, and a relative one has no origin on the server; write the handler by hand"
    : undefined
}

const PAGE_FILE = /^src\/routes\/(?:(.+)\/)?\+page(?:\.server)?\.[cm]?[jt]s$/

/** The `load` of `+page.server.ts` or `+page.ts` becomes a `GET` handler of `server/pages/`, which `+page.svelte` names in its `reads`. */
function pageLoad(file: SourceFile): FixResult {
  const leave = (reason: string): FixResult => ({ edits: [], left: [{ at: 0, reason }] })
  const found = PAGE_FILE.exec(file.path)
  if (!found) return leave("not the load file of a page of `src/routes/`; move it to a handler by hand")
  if (!exportsOf(file.masked).some((entry) => entry.name === "load"))
    return leave("has no `load`; its other exports have rows of their own")
  const folder = found[1]
  const page = folder === undefined ? "index" : GROUP.test(folder.split("/").at(-1)!) ? `${folder}/index` : folder
  const handler = `load${page
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map(capital)
    .join("")}`
  const serverPath = `server/pages/${page}.ts`
  const lifted = lift(file, "load", ["params"], serverPath, OWNED)
  if (typeof lifted === "string") return leave(lifted.startsWith("is ") ? `\`load\` ${lifted}` : lifted)
  const { at } = exportsOf(file.masked).find((entry) => entry.name === "load")!
  const declaration = declarationAt(file.masked, at, "load")!
  const universal = !file.path.includes("+page.server.")
  const reason = universal
    ? universalReason(file.source.slice(at, declaration.end), file.masked.slice(at, declaration.end))
    : undefined
  if (reason) return leave(reason)
  const lines = [`import { defineHandler } from "${SERVER}";`, ...new Set(lifted.copied)]
  const serverText = `${lines.join("\n")}\n\n${lifted.text}\n\nexport const ${handler} = defineHandler({ method: "GET", handler: load });\n`
  const shown = pageRead({
    path: `src/routes/${folder === undefined ? "" : `${folder}/`}+page.svelte`,
    page: `${page}.svelte`,
    library: "svelte",
    handler,
    masked: file.masked,
    declaration,
    like: serverText,
    joinsRest: true,
  })
  if (typeof shown === "string") return leave(shown)
  return {
    edits: [],
    left: [],
    files: [{ path: serverPath, text: serverText, door: [handler] }],
    page: shown,
    note: universal ? HANDLER_ON_SERVER : HANDLER_ADDRESS,
  }
}

const ENDPOINT_FILE = /^src\/routes\/(?:(.+)\/)?\+server\.[cm]?[jt]s$/

/** Each exported method of `+server.ts` becomes a raw handler with its `route`, in `server/routes/`, exported from `server/index.ts`. */
function endpoint(file: SourceFile): FixResult {
  const leave = (reason: string): FixResult => ({ edits: [], left: [{ at: 0, reason }] })
  const found = ENDPOINT_FILE.exec(file.path)
  if (!found)
    return leave("not the endpoint of a folder of `src/routes/`; write `defineHandler({ route, raw: true })` by hand")
  const folder = found[1] ?? ""
  const read = routeOf(folder)
  if (typeof read === "string") return leave(read)
  const { route, words } = read
  const names = exportsOf(file.masked).map((entry) => entry.name)
  if (names.includes("fallback")) return leave('exports `fallback`; write a handler with `method: "*"` by hand')
  return rawEndpoint(file, { names, route, words, serverPath: `server/routes/${folder || "index"}.ts`, owned: OWNED })
}

const PAGE_DATA = "`data` of `$props()` is read with `useData(reads)`, as `data.value.<name>`"
const REST = "`[...rest]` matches an empty path in SvelteKit, and `[[...rest]]` does in Hamur"
const ADAPTER =
  "set the `preset` key of `hamur.config.ts`, which is `bun` when there is none: `@sveltejs/adapter-node` is `node`, which needs Node 26 or newer"
const LOAD_CELL = `${code("reads")} in the page, naming a ${code("GET")} handler`

const PAGE_SVELTE = /^src\/routes\/(?:(.+)\/)?\+page\.svelte$/
const ROUTE_SVELTE = /\/\+(?:page|layout)(?:@[^/]*)?\.svelte$/

const ENV_FILE = /^src\/env\.[jt]s$/
const ENV_VARIABLES = /(?<![\w$.])export\s+const\s+variables\s*=\s*(?=defineEnvVars\s*\()/

/** A page whose folder holds a layout or more pages is the folder's `index`: `item.svelte` beside `item/` is the parent of `item/`, and shows its own page for every path below it. */
const place: NonNullable<MigrationSource["place"]> = (path, to, paths, texts) => {
  if (to !== undefined && ENV_FILE.test(path) && !ENV_VARIABLES.test(sourceFile(path, texts.get(path) ?? "").masked))
    return { to, left: "exports no `variables` of `defineEnvVars`; write `app/env.ts` by hand" }
  const found = PAGE_SVELTE.exec(path)
  if (to === undefined || !found) return undefined
  const folder = found[1]
  const inside = folder === undefined ? "src/routes/" : `src/routes/${folder}/`
  const below = (start: string): boolean =>
    [...paths].some((other) => other !== path && other.startsWith(start) && ROUTE_SVELTE.test(other))
  // Hamur drops a file named `index` from the path, so a folder of that name needs one inside it.
  const moves = folder?.split("/").at(-1) === "index" || (!to.endsWith("/index.svelte") && below(inside))
  const placed = moves ? to.replace(/\.svelte$/, "/index.svelte") : to
  if (placed.endsWith("/index.svelte") && below(`${inside}index/`))
    return { to: placed, left: "`index.svelte` would wrap the folder `index` beside it; move the page by hand" }
  return moves ? { to: placed } : undefined
}

/** `export const variables = defineEnvVars({ … })` of `src/env.ts` becomes the default export that Hamur reads. */
function envFile({ masked }: SourceFile): FixResult {
  const found = ENV_VARIABLES.exec(masked)
  return {
    edits: found ? [{ start: found.index, end: found.index + found[0].length, text: "export default " }] : [],
    left: [],
  }
}

/** What a SvelteKit app uses, and its Hamur equivalent. `apps/web/content/15.7-migrating-from-sveltekit.md` agrees row by row (`sveltekit.test.ts`). */
export const sveltekit: MigrationSource = {
  id: "sveltekit",
  name: "SvelteKit",
  config: ["svelte.config.js", "svelte.config.ts"],
  configCall: { name: "sveltekit", files: ["vite.config.ts", "vite.config.js"] },
  packages: ["@sveltejs/kit"],
  dirs: [
    "src/routes",
    "src/params",
    "src/lib",
    "src/hooks.server.ts",
    "src/hooks.server.js",
    "src/hooks.client.ts",
    "src/hooks.client.js",
    "src/hooks.ts",
    "src/hooks.js",
    "src/env.ts",
    "src/env.js",
    "src/params.ts",
    "src/params.js",
    "src/app.html",
    "static",
    "vite.config.ts",
    "vite.config.js",
  ],
  skip: ["node_modules", ".svelte-kit", "build", "dist"],
  assets: {
    extensions: ["*"],
    to: (path) => (path.startsWith("static/") ? `public/${path.slice("static/".length)}` : undefined),
  },
  specifiers: SPECIFIERS,
  place,
  rows: [
    convention(
      "src/routes/+page.svelte",
      "app/pages/index.svelte",
      `${PAGE_DATA}, where the page's \`reads\` name the handler`,
      { to: "app/pages/index.svelte" },
    ),
    convention(
      "src/routes/(*)/+page.svelte",
      "app/pages/(group)/index.svelte",
      `a group's own page is its \`index\`; ${PAGE_DATA}; move it by hand`,
    ),
    convention(
      "src/routes/**/(*)/+page.svelte",
      "app/pages/{path}/index.svelte",
      `a group's own page is its \`index\`; ${PAGE_DATA}`,
      { to: "app/pages/{path}/index.svelte" },
    ),
    convention("src/routes/**/+page.svelte", "app/pages/{path}.svelte", `${PAGE_DATA}; ${REST}`, {
      to: "app/pages/{path}.svelte",
    }),
    convention(
      "src/routes/**/+page@*.svelte",
      "meta.parents",
      "`meta.parents: false` leaves out every parent page and layout, or the name of the last parent to keep; the page still names its layout with `meta.layout`; move the page by hand",
    ),
    convention(
      "src/routes/+layout.svelte",
      "app/layouts/default.svelte",
      "a layout renders `children` with `{@render children()}`; a page picks another layout with `meta.layout`",
      { to: "app/layouts/default.svelte" },
    ),
    convention(
      "src/routes/**/+layout.svelte",
      "app/pages/{path}.svelte",
      "a folder's layout is its parent page, which renders `Outlet`; the folder's own page is then its `index`",
    ),
    convention(
      "src/routes/**/+layout@*.svelte",
      "meta.layout",
      "a layout names its parent layout with `meta.layout`; move it by hand",
    ),
    convention(
      "src/routes/+error.svelte",
      "app/error.svelte",
      "the app error page; it reads the error with `useError()`",
    ),
    convention(
      "src/routes/**/+error.svelte",
      "app/pages/{path}/_error.svelte",
      "the route boundary of the folder; it reads the error with `useError()`",
    ),
    ...["server.", ""].flatMap((kind) =>
      routes(
        `+page.${kind}*`,
        "load",
        "the handler gets `{ params, query }`; `error`, `redirect` and the other names of `@sveltejs/kit` in it are left",
        { transform: "pageLoad" },
      ).map((row) => ({ ...row, hamur: LOAD_CELL })),
    ),
    ...["server.", ""].flatMap((kind) =>
      routes(
        `+layout.${kind}*`,
        "reads",
        "write a `GET` handler and name it in the `reads` of the layout, or of the parent page a folder's layout becomes, which shows it with `useData(reads)`",
      ).map((row) => ({ ...row, hamur: `${code("reads")} in the layout` })),
    ),
    ...routes(
      "+server.*",
      "defineHandler({ route, raw: true })",
      "each exported method becomes a handler with that `method`, exported from `server/index.ts`; the original file stays",
      { transform: "endpoint" },
    ),
    convention(
      "src/hooks.server.*",
      "defineServer({ middleware })",
      "`handle` becomes a request step in `server/index.ts`; `event.locals` is `event.context`",
    ),
    convention(
      "src/hooks.client.*",
      "app/plugins/errors.client.ts",
      "`handleError` is an `app:error` hook in a client plugin",
    ),
    convention(
      "src/hooks.*",
      "app/reroute.ts",
      "`reroute` is `input(url)` of `app/reroute.ts` and `transport` is the export of `app/transport.ts`",
    ),
    ...["ts", "js"].map((ext): MigrationRow => ({
      match: { kind: "file", glob: `src/env.${ext}` },
      hamur: code(`app/env.${ext}`),
      status: "manual",
      note: "`export const variables = defineEnvVars({ … })` is `export default defineEnv({ … })`; a `static` entry has `public: true` too and is read as `import.meta.env.NAME`",
      rewrite: { kind: "move", to: `app/env.${ext}`, transform: "envFile" },
    })),
    convention(
      "src/params.*",
      "app/params/<name>.ts",
      "each entry of `defineParams` is a file that exports `match(param)`, which returns a boolean; `params` keeps the text of the path, so parse it in the handler",
    ),
    convention(
      "src/app.html",
      "app.head",
      "Hamur writes the document: its `<head>` tags are `app.head` of `hamur.config.ts`, `<html lang>` is `htmlAttrs` and the attributes of `<body>` are `bodyAttrs`; then delete the file",
    ),
    convention("static/**", "public/{path}", "the files are served as they are at the same URL", {
      to: "public/{path}",
    }),
    convention("src/params/**", "app/params/{path}", "the matcher keeps its `match(param)` function", {
      to: "app/params/{path}",
      status: "same",
    }),
    convention(
      "src/lib/server/**",
      "server/utils/{path}",
      "import it from a handler with a relative path; `$lib/server` has no alias",
    ),
    convention(
      "src/lib/**",
      "app/lib/{path}",
      '`$lib` has no default alias; move the files under `app/` and import them with `#app/` (`"#app/*": "./app/*"` in package.json imports)',
    ),
    convention(
      "svelte.config.*",
      "hamur.config.ts",
      'with `defineConfig` of `hamur` and `framework: "svelte"`; each key has a row of its own',
    ),
    convention(
      "vite.config.*",
      "hamur.config.ts",
      "each key of `sveltekit({ … })` has a row of its own, and `@tailwindcss/vite` is `@hamur/tailwind` in `use`; delete the file when no other tool reads it",
    ),
    {
      match: { kind: "import", from: "@sveltejs/kit/vite" },
      hamur: "–",
      status: "none",
      note: "remove it with `vite.config.*`; the Svelte adapter compiles `.svelte` files",
    },
    {
      match: { kind: "dependency", name: "@sveltejs/enhanced-img" },
      hamur: importedFrom("Img", "@hamur/image/svelte"),
      status: "manual",
      note: "`<enhanced:img src>` is `Img`, with `@hamur/image` in `use`",
    },
    {
      match: { kind: "dependency", name: "@sveltejs/kit" },
      hamur: `${code("hamur")}, ${code(SVELTE)}`,
      status: "manual",
      note: `${code("bun remove @sveltejs/kit")}, then ${code(`bun add hamur ${SVELTE}`)}`,
    },
    ...["auto", "node", "static", "cloudflare", "vercel", "netlify"].map((name): MigrationRow => ({
      match: { kind: "dependency", name: `@sveltejs/adapter-${name}` },
      hamur: code("preset"),
      status: "manual",
      note: ADAPTER,
    })),
    {
      match: { kind: "dependency", name: "@sveltejs/vite-plugin-svelte" },
      hamur: "–",
      status: "none",
      note: "remove it; the Svelte adapter compiles `.svelte` files",
    },
    ...exported([
      {
        name: "actions",
        hamur: importedFrom("defineHandler", SERVER),
        status: "manual",
        note: "a handler for each action, exported from `server/index.ts`; a form posts to it with `Form action={fn}`",
      },
      {
        name: "prerender",
        hamur: code("routeRules"),
        status: "manual",
        note: "a `prerender` route rule for the page's path",
      },
      {
        name: "ssr",
        hamur: code("meta.ssr"),
        status: "manual",
        note: "`export const meta = { ssr: false }` in the page",
      },
      {
        name: "csr",
        hamur: code("meta.scripts"),
        status: "manual",
        note: "`csr = false` is `export const meta = { scripts: false }` in the page: HTML and CSS only, no script",
      },
      { name: "trailingSlash", hamur: code("app.trailingSlash"), status: "manual", note: "one key for the whole app" },
      {
        name: "entries",
        hamur: `${code("entries")} in the page`,
        status: "manual",
        note: "`export const entries` is a literal list of the params of each path, or a handler imported from `#server` that returns it",
      },
    ]),
    {
      match: { kind: "import", from: "$lib", below: true },
      hamur: code("#app/lib/…"),
      status: "manual",
      note: "the files of `src/lib/` move to `app/lib/`; `$lib/server` has no alias, so a handler imports it with a relative path",
    },
    {
      match: { kind: "import", from: "#lib", below: true },
      hamur: code("#lib/…"),
      status: "manual",
      note: "the imports stay; when the files of `src/lib/` move to `app/lib/`, point `#lib` and `#lib/*` of package.json `imports` there",
    },
    ...["./$types", "./$types.js"].map((from): MigrationRow => ({
      match: { kind: "import", from },
      hamur: code("./+types/<page>"),
      status: "manual",
      note: "`hamur typegen` writes the types of a page there; `useData(reads)` needs none, so delete the import with the `data` prop it types",
    })),
    ...imports("$app/navigation", [
      {
        name: "goto",
        hamur: importedFrom("navigateTo", SVELTE),
        status: "manual",
        note: "`replaceState: true` is `replace: true`",
        rewrite: { kind: "import", from: SVELTE, name: "navigateTo" },
      },
      {
        name: "invalidateAll",
        hamur: importedFrom("useRouter", SVELTE),
        status: "manual",
        note: "`useRouter().refresh()` reads the page's data again",
      },
      {
        name: "invalidate",
        hamur: importedFrom("useRouter", SVELTE),
        status: "manual",
        note: "`useRouter().refresh(fn)` calls the handler `fn` of the page's `reads` again",
      },
      {
        name: "beforeNavigate",
        hamur: importedFrom("onBeforeNavigate", SVELTE),
        status: "manual",
        note: "check its callback against Hamur's `Navigation`",
      },
      {
        name: "afterNavigate",
        hamur: importedFrom("onAfterNavigate", SVELTE),
        status: "manual",
        note: "check its callback against Hamur's `Navigation`",
      },
      {
        name: "onNavigate",
        hamur: importedFrom("onNavigate", SVELTE),
        status: "manual",
        note: "check its callback against Hamur's `Navigation`",
      },
      {
        name: "preloadData",
        hamur: importedFrom("useRouter", SVELTE),
        status: "manual",
        note: "`useRouter().prefetch(path)`",
      },
      {
        name: "preloadCode",
        hamur: importedFrom("useRouter", SVELTE),
        status: "manual",
        note: "`useRouter().prefetch(path, { data: false })` loads the chunks only",
      },
      {
        name: "pushState",
        hamur: importedFrom("useRouter", SVELTE),
        status: "manual",
        note: "`useRouter().pushState(url, state)` adds a history entry and calls no handler",
      },
      {
        name: "replaceState",
        hamur: importedFrom("useRouter", SVELTE),
        status: "manual",
        note: "`useRouter().replaceState(url, state)` replaces the entry on screen and calls no handler",
      },
      {
        name: "disableScrollHandling",
        hamur: importedFrom("disableScrollHandling", SVELTE),
        status: "same",
        rewrite: { kind: "import", from: SVELTE },
      },
    ]),
    ...["$app/stores", "$app/state"].flatMap((from) =>
      imports(from, [
        {
          name: "page",
          hamur: importedFrom("useRoute", SVELTE),
          status: "manual",
          note: "`useRoute()` has `path`, `params` and `query`; `page.url.pathname` is `useRoute().path`",
        },
        {
          name: "navigating",
          hamur: importedFrom("useNavigation", SVELTE),
          status: "manual",
          note: "`useNavigation().state` is `idle` or `loading`",
        },
        {
          name: "updated",
          hamur: importedFrom("useAppUpdate", SVELTE),
          status: "manual",
          note: "`useAppUpdate().available` turns `true` when a new build is deployed",
        },
      ]),
    ),
    ...["$app/environment", "$app/env"].flatMap((from) =>
      imports(from, [
        {
          name: "browser",
          hamur: code("import.meta.client"),
          status: "manual",
          note: "a constant of the build, not an import",
        },
        {
          name: "dev",
          hamur: code("import.meta.dev"),
          status: "manual",
          note: "a constant of the build, not an import",
        },
        {
          name: "building",
          hamur: code("import.meta.prerender"),
          status: "manual",
          note: "`true` while `hamur generate` renders; the build does not run the app otherwise",
        },
        {
          name: "version",
          hamur: importedFrom("useAppUpdate", SVELTE),
          status: "manual",
          note: "`useAppUpdate().buildId` is the build the server serves, when it is newer than the page's",
        },
      ]),
    ),
    ...imports("$app/env/private", [
      {
        hamur: code("#hamur/env/private"),
        status: "manual",
        note: "the names are the entries of `app/env.ts`; server only, as in SvelteKit",
        rewrite: { kind: "import", from: "#hamur/env/private" },
      },
    ]),
    ...imports("$app/env/public", [
      {
        hamur: code("#hamur/env/public"),
        status: "manual",
        note: "the names are the entries of `app/env.ts` with `public: true`; read a `static` one as `import.meta.env.NAME`",
        rewrite: { kind: "import", from: "#hamur/env/public" },
      },
    ]),
    ...imports("@sveltejs/kit/env", [
      {
        name: "defineEnvVars",
        hamur: importedFrom("defineEnv", "hamur"),
        status: "manual",
        note: "the entries keep `public`, `static`, `schema` and `description`",
        rewrite: { kind: "import", from: "hamur", name: "defineEnv" },
      },
    ]),
    ...imports("@sveltejs/kit/params", [
      {
        name: "defineParams",
        hamur: code("app/params/<name>.ts"),
        status: "manual",
        note: "a file for each entry, which exports `match(param)`",
      },
    ]),
    ...imports("$app/forms", [
      {
        name: "enhance",
        hamur: importedFrom("Form", SVELTE),
        status: "manual",
        note: "`Form` renders a plain form that works with JavaScript off; `enhance(form, options)` of `hamur/app` takes `onSubmit`",
      },
      { name: "applyAction", status: "none", note: "`useAction(fn)` holds the result of the handler" },
      { name: "deserialize", status: "none", note: "`useAction(fn)` holds the result of the handler" },
    ]),
    ...imports("$app/paths", [
      { name: "base", hamur: code("app.baseURL"), status: "manual", note: "it ends with `/`" },
      {
        name: "resolve",
        hamur: importedFrom("Link", SVELTE),
        status: "manual",
        note: "`Link to` takes the app path and adds `app.baseURL`; outside a link, `resolveRoute(name, params)` of `hamur/app` gives the address of a named route",
      },
      {
        name: "asset",
        hamur: code("public/"),
        status: "manual",
        note: "write the path of the file, `/potato.jpg`, with `app.baseURL` before it when the app has one",
      },
    ]),
    ...["$env/static/private", "$env/dynamic/private"].flatMap((from) =>
      imports(from, [
        {
          hamur: importedFrom("useRuntimeConfig", SERVER),
          status: "manual",
          note: "a private variable is a key of `runtimeConfig`, read with `useRuntimeConfig()` in a handler",
        },
      ]),
    ),
    ...["$env/static/public", "$env/dynamic/public"].flatMap((from) =>
      imports(from, [
        {
          hamur: importedFrom("useRuntimeConfig", SVELTE),
          status: "manual",
          note: "a public variable is a key of `runtimeConfig.public`",
        },
      ]),
    ),
    ...imports("@sveltejs/kit", [
      {
        name: "error",
        hamur: importedFrom("createError", SERVER),
        status: "manual",
        note: "`throw createError({ status, message })`",
      },
      {
        name: "redirect",
        hamur: importedFrom("redirect", APP),
        status: "manual",
        note: "the status is the optional second argument: `redirect(location, status)`",
      },
      {
        name: "fail",
        hamur: importedFrom("fail", SERVER),
        status: "manual",
        note: "in a handler; the status is 400 to 499",
      },
      { name: "json", hamur: code("Response.json"), status: "manual", note: "a plain `Response`" },
      { status: "none", note: "SvelteKit's types; `useData(reads)` has the type of what the handlers return" },
    ]),
    ...configKeys([
      ...["kit.", ""].flatMap((kit): Parameters<typeof configKeys>[0] => [
        { key: `${kit}adapter`, to: "preset", status: "manual", note: ADAPTER },
        { key: `${kit}paths.base`, to: "app.baseURL", status: "manual", note: "it ends with `/`" },
        {
          key: `${kit}alias`,
          to: "imports",
          status: "manual",
          note: 'add the entries to "imports" in package.json ("#name/*": "./path/*")',
        },
        { key: `${kit}prerender`, to: "routeRules", status: "manual", note: "a `prerender` rule for each path" },
        { key: `${kit}csrf`, to: "server.originCheck", status: "manual", note: "the origin check is on by default" },
        { key: `${kit}files`, status: "none", note: "remove it; Hamur reads `app/`, `server/` and `shared/`" },
      ]),
      { key: "preprocess", status: "none", note: "remove it; the Svelte adapter compiles `.svelte` files" },
      { key: "compilerOptions", status: "none", note: "remove it; the Svelte adapter compiles `.svelte` files" },
    ]),
  ],
  transforms: { pageLoad, endpoint, envFile },
}
