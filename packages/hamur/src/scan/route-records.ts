import type { RouteRecord } from "./types.ts"

export function mainRecords(routes: RouteRecord[]): RouteRecord[] {
  return routes.flatMap((route) => [route, ...mainRecords(route.children)])
}

export function recordsWithSlots(routes: RouteRecord[]): RouteRecord[] {
  return routes.flatMap((route) => [
    route,
    ...recordsWithSlots(route.children),
    ...Object.values(route.slots ?? {}).flatMap((slot) => [
      ...recordsWithSlots(slot.routes),
      ...recordsWithSlots(slot.intercepts),
    ]),
  ])
}
