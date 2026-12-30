import { expect, test } from "bun:test"
import { createServerRouter } from "../server/routes.ts"
import {
  cookieValue,
  createDevDataGuard,
  createDevToken,
  devCookieValue,
  isDevDataRoute,
  isLocalRequest,
  isSameOrigin,
  sameToken,
  withoutDevCookie,
} from "./dev-data.ts"

const paths = {
  baseURL: "/base/",
  reload: "/_hamur/reload",
  handlerRoutes: ["/_hamur/content/dev", "/__mock"],
}
const url = (path: string) => new URL(`http://localhost:3000${path}`)

test("the dev data routes, and nothing else", () => {
  for (const path of [
    "/base/_hamur/devtoolsx",
    "/base/_hamur/routes-x",
    "/_hamur/devtools/",
    "/_hamur/dev/mcp",
    "/base/_hamur/tasks",
    "/base/_hamur/tasks/seed",
    "/base/_hamur/devtools/",
    "/base/_hamur/devtools",
    "/base/_hamur/devtools/api/tabs",
    "/base/_hamur/open-in-editor",
    "/base/_hamur/routes",
    "/base/_hamur/inspect",
    "/base/_hamur/dev/mcp",
    "/_hamur/logs",
    "/_hamur/overlay",
    "/_hamur/reload?devtools=1",
    "/base/_hamur/content/dev/errors.json",
  ])
    expect({ path, data: isDevDataRoute(url(path), paths) }).toEqual({ path, data: true })
  for (const path of ["/_hamur/reload", "/_hamur/reload?stamp=1", "/base/__mock/a", "/base/"])
    expect({ path, data: isDevDataRoute(url(path), paths) }).toEqual({ path, data: false })
})

test("a percent-encoded dev data route takes the rule as the router would match it, and a malformed escape takes it too", () => {
  for (const path of [
    "/base/_hamur/devtool%73/api/db/query",
    "/base/%5Fhamur/devtools/api/storage/item",
    "/base/_hamur/devtools%2Fapi/storage/mounts",
    "/%5Fhamur/logs",
    "/_hamur/reloa%64?devtools=1",
    "/base/_hamur/%6Fpen-in-editor",
    "/base/%E0%A4%A/x",
  ])
    expect({ path, data: isDevDataRoute(url(path), paths) }).toEqual({ path, data: true })
  expect(isDevDataRoute(url("/base/%5Fhamur/devtoolsx"), paths)).toBe(true)
})

test("same origin: no Origin or the request's own, and Sec-Fetch-Site absent, same-origin or none", () => {
  const request = (headers: Record<string, string>) => new Request("http://localhost:3000/_hamur/logs", { headers })
  for (const headers of [
    {},
    { origin: "http://localhost:3000" },
    { "sec-fetch-site": "same-origin" },
    { "sec-fetch-site": "none" },
  ] as Record<string, string>[])
    expect(isSameOrigin(request(headers))).toBe(true)
  for (const headers of [
    { origin: "http://localhost:5173" },
    { origin: "null" },
    { origin: "https://evil.example" },
    { "sec-fetch-site": "same-site" },
    { "sec-fetch-site": "cross-site" },
  ] as Record<string, string>[])
    expect(isSameOrigin(request(headers))).toBe(false)
})

test("local: a loopback peer, a local Host and no proxy header", () => {
  const request = (host: string, headers: Record<string, string> = {}) =>
    new Request(`http://${host}/_hamur/logs`, { headers })
  for (const [host, peer] of [
    ["localhost:3000", "127.0.0.1"],
    ["127.0.0.1:3000", "::1"],
    ["[::1]:3000", "::ffff:127.0.0.1"],
    ["app.localhost:3000", "127.0.0.2"],
  ])
    expect(isLocalRequest(request(host), peer)).toBe(true)
  expect(isLocalRequest(request("localhost:3000"), "192.168.1.20")).toBe(false)
  expect(isLocalRequest(request("localhost:3000"), undefined)).toBe(false)
  expect(isLocalRequest(request("a.ngrok.app"), "127.0.0.1")).toBe(false)
  expect(isLocalRequest(request("192.168.1.20:3000"), "127.0.0.1")).toBe(false)
  for (const name of [
    "forwarded",
    "x-forwarded-for",
    "x-forwarded-host",
    "x-forwarded-proto",
    "x-forwarded-port",
    "x-real-ip",
    "cf-connecting-ip",
    "true-client-ip",
    "via",
    "cdn-loop",
  ]) {
    expect({ name, local: isLocalRequest(request("localhost:3000", { [name]: "1" }), "127.0.0.1") }).toEqual({
      name,
      local: false,
    })
  }
  expect(isLocalRequest(request("localhost:3000", { "sec-fetch-site": "same-origin" }), "127.0.0.1")).toBe(true)
  expect(isLocalRequest(request("localhost:3000", { "sec-fetch-site": "none" }), "127.0.0.1")).toBe(true)
  for (const site of ["same-site", "cross-site"])
    expect(isLocalRequest(request("localhost:3000", { "sec-fetch-site": site }), "127.0.0.1")).toBe(false)
})

test("the token is 43 base64url characters, and the cookie is removed from the request alone", async () => {
  const token = createDevToken()
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(createDevToken()).not.toBe(token)
  expect(sameToken(token, token)).toBe(true)
  expect(sameToken(token.slice(1), token)).toBe(false)
  const request = new Request("http://localhost:3000/a", {
    method: "POST",
    body: "x",
    headers: { cookie: `theme=dark; hamur-dev-3000=${token}; hamur-dev-4000=other` },
  })
  const stripped = withoutDevCookie(request)
  expect(stripped.headers.get("cookie")).toBe("theme=dark")
  expect(await stripped.text()).toBe("x")
  expect(
    withoutDevCookie(
      new Request("http://localhost:3000/", { headers: { cookie: `hamur-dev-3000=${token}` } }),
    ).headers.has("cookie"),
  ).toBe(false)
  const untouched = new Request("http://localhost:3000/", { headers: { cookie: "theme=dark" } })
  expect(withoutDevCookie(untouched)).toBe(untouched)
  expect(devCookieValue(token, 3000)).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(devCookieValue(token, 3000)).not.toBe(devCookieValue(token, 3001))
  expect(devCookieValue(token, 3000)).not.toContain(token)
  expect(cookieValue(request, "hamur-dev-3000")).toBe(token)
})

test("the guard hands the token to a device, refuses a dev data route without it, and logs once per peer", async () => {
  const warned: string[] = []
  const guard = createDevDataGuard({
    token: "t".repeat(43),
    secure: true,
    paths: () => paths,
    warn: (line) => warned.push(line),
  })
  const handed = guard.check(
    new Request("http://192.168.1.20:3000/a?x=1&hamur-dev-token=" + "t".repeat(43)),
    "192.168.1.30",
    3000,
  )!
  expect(handed.status).toBe(303)
  expect(handed.headers.get("location")).toBe("/a?x=1")
  expect(handed.headers.get("set-cookie")).toBe(
    `hamur-dev-3000=${devCookieValue("t".repeat(43), 3000)}; Path=/; HttpOnly; SameSite=Strict; Secure`,
  )
  const offsite = guard.check(
    new Request(`http://192.168.1.20:3000//evil.example/x?y=2&hamur-dev-token=${"t".repeat(43)}`),
    "192.168.1.30",
    3000,
  )!
  expect(offsite.headers.get("location")).toBe("/evil.example/x?y=2")
  const wrong = guard.check(new Request("http://192.168.1.20:3000/?hamur-dev-token=nope"), "192.168.1.30", 3000)!
  expect({ status: wrong.status, text: await wrong.text() }).toEqual({ status: 403, text: "Wrong dev token" })

  const remote = (headers: Record<string, string> = {}) =>
    guard.check(new Request("http://192.168.1.20:3000/_hamur/logs", { headers }), "192.168.1.30", 3000)
  const refused = remote()!
  expect(refused.status).toBe(403)
  expect(await refused.text()).toBe(
    "/_hamur/logs needs the dev token on this device; open a URL with ?hamur-dev-token=<token> as hamur dev printed it",
  )
  remote()
  expect(warned).toEqual(["Refused /_hamur/logs from 192.168.1.30: no dev token"])
  expect(remote({ cookie: `hamur-dev-3000=${devCookieValue("t".repeat(43), 3000)}` })).toBeUndefined()
  expect(remote({ cookie: `hamur-dev-3000=${"t".repeat(43)}` })?.status).toBe(403)
  expect(remote({ cookie: `hamur-dev-3000=${devCookieValue("t".repeat(43), 4000)}` })?.status).toBe(403)
  expect(remote({ cookie: `hamur-dev-4000=${"t".repeat(43)}` })?.status).toBe(403)
  expect(guard.check(new Request("http://192.168.1.20:3000/about"), "192.168.1.30", 3000)).toBeUndefined()
  for (const path of [
    "/base/_hamur/devtool%73/api/db/query",
    "/base/%5Fhamur/devtools/api/storage/item?mount=data&key=a",
    "/base/%5f%68amur/devtools/api/storage/mounts",
  ]) {
    expect({
      path,
      status: guard.check(new Request(`http://192.168.1.20:3000${path}`, { method: "POST" }), "192.168.1.30", 3000)
        ?.status,
    }).toEqual({ path, status: 403 })
    expect({
      path,
      status: guard.check(
        new Request(`http://localhost:3000${path}`, { headers: { origin: "https://evil.example" } }),
        "127.0.0.1",
        3000,
      )?.status,
    }).toEqual({ path, status: 403 })
  }
  const cross = guard.check(
    new Request("http://localhost:3000/_hamur/logs", { headers: { origin: "http://localhost:5173" } }),
    "127.0.0.1",
    3000,
  )!
  expect(await cross.text()).toBe("Cross-site request to /_hamur/logs refused")
})

test("browser calls and registered files are public below the base", () => {
  const served = { ...paths, asset: (path: string) => path === "/base/_hamur/a.png" }
  for (const path of ["fn/abc", "components/Banner", "islands/Score", "a.png"])
    expect(isDevDataRoute(url("/base/_hamur/" + path), served)).toBe(false)
})
test("task list and run require local access or a dev cookie and the same origin", () => {
  const token = "t".repeat(43)
  const guard = createDevDataGuard({ token, secure: false, paths: () => paths, warn: () => {} })
  let runs = 0
  for (const [method, path] of [
    ["GET", "tasks"],
    ["POST", "tasks/echo"],
    ["POST", "ta%73ks/echo"],
    ["GET", "new.json"],
  ] as const) {
    const check = (peer: string, headers: Record<string, string> = {}) => {
      const denied = guard.check(new Request(url("/base/_hamur/" + path), { method, headers }), peer, 3000)
      if (!denied) runs++
      return denied?.status
    }
    expect(check("192.168.1.30")).toBe(403)
    expect(check("127.0.0.1", { origin: "http://localhost:3001" })).toBe(403)
    expect(check("127.0.0.1")).toBeUndefined()
    expect(check("192.168.1.30", { cookie: "hamur-dev-3000=" + devCookieValue(token, 3000) })).toBeUndefined()
  }
  expect(runs).toBe(8)
})

test("an app on the network uses module endpoints and registered files with a catch-all dev handler", () => {
  const router = createServerRouter(
    [
      ["GET", "synced"],
      ["GET", "cms/search/**:path"],
      ["GET", "polar/return"],
      ["GET", "polar/download/**:path"],
      ["GET", "polar/invoice/**:path"],
      ["GET", "polar/fake/checkout/:id"],
      ["POST", "polar/fake/control"],
      ["POST", "reports"],
      ["POST", "polar/webhook"],
      ["GET", "auth/session"],
      ["DELETE", "auth/session"],
      ["GET", "auth/atproto/client-metadata.json"],
      ["GET", "cms/media/:file"],
      ["PUT", "cms/media/:file"],
      ["POST", "content/query"],
      ["GET", "icons/**:path"],
      ["GET", "image/**:path"],
      ["GET", "og/**:path"],
      ["GET", "i18n/:code"],
      ["POST", "scripts/p/**:path"],
    ].map(([method, path]) => ({
      name: "example",
      path: "/_hamur/" + path,
      method: method!,
      handler: async () => ({}),
      fn: { id: "example", name: "example", file: "", export: "example", raw: true },
    })),
    paths.baseURL,
  )
  const routes = {
    ...paths,
    production: (pathname: string, _path: string, method: string) => !!router.match(pathname, method),
    handlerRoutes: ["/", ...paths.handlerRoutes, "/_hamur/qwik", "/_hamur/cms/extensions/dev.js"],
    asset: (path: string) => path === "/base/_hamur/body-a1b2c3d4.woff2" || path === "/base/_hamur/cms/admin/index.js",
  }
  const guard = createDevDataGuard({ token: "t", secure: false, paths: () => routes, warn: () => {} })
  const check = (path: string, method = "GET") =>
    guard.check(new Request(url("/base/_hamur/" + path), { method }), "192.168.1.30", 3000)?.status
  for (const path of [
    "fn/abc",
    "islands/Score",
    "components/Banner",
    "body-a1b2c3d4.woff2",
    "synced",
    "auth/session",
    "auth/atproto/client-metadata.json",
    "cms/media/42.png",
    "cms/search/news.a.json",
    "cms/admin/index.js",
    "cms/extensions/dev.js",
    "content/dev/chunks/posts.json",
    "content/dev/search/pages.json",
    "icons/tabler.json",
    "image/w_32/photo.webp",
    "og/post.a.png",
    "i18n/tr",
    "qwik/abc.js",
    "polar/return",
    "polar/download/a",
    "polar/invoice/a",
    "polar/fake/checkout/123",
  ])
    expect(check(path), path).toBeUndefined()
  for (const path of ["reports", "content/query", "scripts/p/ga/collect", "polar/webhook"])
    expect(check(path, "POST"), path).toBeUndefined()
  expect(check("polar/fake/control", "POST")).toBe(403)
  expect(check("cms/media/a", "PUT")).toBeUndefined()
  expect(check("auth/session", "DELETE")).toBeUndefined()
  for (const path of [
    "tasks",
    "content/dev/errors.json",
    "content/refresh",
    "devtools/api/mail/render",
    "polar/fake/control",
    "cms/other",
    "unregistered.js",
  ])
    expect(check(path), path).toBe(403)
  expect(check("content/dev/chunks/posts.json", "POST")).toBe(403)
})
