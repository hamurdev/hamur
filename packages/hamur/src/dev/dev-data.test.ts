import { expect, test } from "bun:test"
import {
  cookieValue,
  createDevDataGuard,
  createDevToken,
  devCookieValue,
  type DevSelection,
  isLocalRequest,
  isSameOrigin,
  sameToken,
  withoutDevCookie,
} from "./dev-data.ts"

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
    warn: (line) => warned.push(line),
  })
  const handle = () => new Response("handler")
  const check = async (request: Request, peer: string, port: number, kind: DevSelection["kind"] = "data") => {
    const checked = await guard.check(request, peer, port, async () => ({ kind, handle }))
    if (checked instanceof Response) return checked
    expect(checked).toBe(handle)
  }
  const handed = (await check(
    new Request("http://192.168.1.20:3000/a?x=1&hamur-dev-token=" + "t".repeat(43)),
    "192.168.1.30",
    3000,
  ))!
  expect(handed.status).toBe(303)
  expect(handed.headers.get("location")).toBe("/a?x=1")
  expect(handed.headers.get("set-cookie")).toBe(
    `hamur-dev-3000=${devCookieValue("t".repeat(43), 3000)}; Path=/; HttpOnly; SameSite=Strict; Secure`,
  )
  const offsite = (await check(
    new Request(`http://192.168.1.20:3000//evil.example/x?y=2&hamur-dev-token=${"t".repeat(43)}`),
    "192.168.1.30",
    3000,
  ))!
  expect(offsite.headers.get("location")).toBe("/evil.example/x?y=2")
  const wrong = (await check(new Request("http://192.168.1.20:3000/?hamur-dev-token=nope"), "192.168.1.30", 3000))!
  expect({ status: wrong.status, text: await wrong.text() }).toEqual({ status: 403, text: "Wrong dev token" })

  const remote = (headers: Record<string, string> = {}) =>
    check(new Request("http://192.168.1.20:3000/_hamur/logs", { headers }), "192.168.1.30", 3000)
  const refused = (await remote())!
  expect(refused.status).toBe(403)
  expect(await refused.text()).toBe(
    "/_hamur/logs needs the dev token on this device; open a URL with ?hamur-dev-token=<token> as hamur dev printed it",
  )
  await remote()
  expect(warned).toEqual(["Refused /_hamur/logs from 192.168.1.30: no dev token"])
  expect(await remote({ cookie: `hamur-dev-3000=${devCookieValue("t".repeat(43), 3000)}` })).toBeUndefined()
  expect((await remote({ cookie: `hamur-dev-3000=${"t".repeat(43)}` }))?.status).toBe(403)
  expect((await remote({ cookie: `hamur-dev-3000=${devCookieValue("t".repeat(43), 4000)}` }))?.status).toBe(403)
  expect((await remote({ cookie: `hamur-dev-4000=${"t".repeat(43)}` }))?.status).toBe(403)
  for (const kind of ["asset", "reload", "fn", "islands", "components", "app"] as const)
    expect(await check(new Request("http://192.168.1.20:3000/about"), "192.168.1.30", 3000, kind)).toBeUndefined()
  const cross = (await check(
    new Request("http://localhost:3000/_hamur/logs", { headers: { origin: "http://localhost:5173" } }),
    "127.0.0.1",
    3000,
  ))!
  expect(await cross.text()).toBe("Cross-site request to /_hamur/logs refused")
})
