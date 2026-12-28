/** The configured path can itself include a query. Match it against the serialized request target. */
export function telemetryEndpoint(baseURL: string, route: string | undefined) {
  const path =
    route === undefined ? undefined : baseURL.replace(/\/+$/, "") + (route.startsWith("/") ? route : "/" + route)
  return {
    path,
    matches(url: string) {
      if (path === undefined) return false
      const start = url.indexOf("/", url.indexOf("//") + 2)
      if (start === -1 || !url.startsWith(path, start)) return false
      const next = url[start + path.length]
      return next === undefined || next === "?" || next === "#"
    },
  }
}
