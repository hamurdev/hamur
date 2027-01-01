import { DiagnosticError } from "../../shared/diagnostic-link.ts"
import type { EntityUid, HeadScope } from "../../authz/parse.ts"
import { formatUid, uidKey } from "../../authz/values.ts"
import type { EntityRef } from "../../shared/authz.ts"
import { HAMUR_E2495 } from "../../shared/diagnostics/texts/server.ts"
import { withinAuthz } from "../context.ts"
import type { HamurEvent } from "../event.ts"
import { linkSource, type AuthzSet } from "./define.ts"
import { isPlain, isRef, shown } from "./entities.ts"

const SLOTS = ["principal", "resource"] as const
const KEYS: readonly string[] = ["template", ...SLOTS]

const targetOf = (scope: HeadScope) => (scope.kind === "any" ? null : scope.kind === "is" ? scope.in : scope.entity)

function fill(scope: HeadScope, value: EntityRef): HeadScope {
  const entity: EntityUid = { kind: "entity", type: value.type, id: value.id, loc: scope.loc }
  if (scope.kind === "any") return scope
  return scope.kind === "is" ? { ...scope, in: entity } : { ...scope, entity }
}

/** Each link as a policy, under its template's id; a link gives exactly the slots its template has, as in Cedar. `origin` names the list in an error. */
export function linkTemplates(
  set: Pick<AuthzSet, "policies" | "entityTypes">,
  links: unknown,
  origin: string,
): AuthzSet["policies"][number][] {
  if (typeof links !== "object" || typeof (links as Iterable<unknown> | null)?.[Symbol.iterator] !== "function")
    throw new DiagnosticError("HAMUR_E2306", `${origin} ${shown(links)}, which is not a list of template links`)
  let pending = false
  const list = Array.from(links as Iterable<unknown>, (link) => {
    if (link instanceof Promise) {
      pending = true
      link.catch(() => {})
    }
    return link
  })
  if (pending) throw new DiagnosticError("HAMUR_E2306", `${origin} a list of promises; await them with Promise.all`)
  const templates = new Map(set.policies.filter(({ policy }) => policy.template).map((entry) => [entry.id, entry]))
  return list.map((link) => {
    if (!isPlain(link))
      throw new DiagnosticError(
        "HAMUR_E2307",
        "a template link is a plain object with template, principal and resource",
      )
    const template = templates.get(link.template as string)
    if (!template)
      throw new DiagnosticError("HAMUR_E2307", `template link names ${shown(link.template)}, which is not a template`)
    const named = `template link of ${JSON.stringify(template.id)}`
    const unknown = Object.keys(link).find((key) => !KEYS.includes(key) && link[key] !== undefined)
    if (unknown !== undefined)
      throw new DiagnosticError("HAMUR_E2307", `${named} has ${JSON.stringify(unknown)}; a link has ${KEYS.join(", ")}`)
    const policy = { ...template.policy, template: false }
    for (const slot of SLOTS) {
      const value = link[slot]
      const open = targetOf(policy[slot])?.kind === "slot"
      if (value === undefined) {
        if (open) throw new DiagnosticError("HAMUR_E2307", `${named} has no ${slot}, and the template has ?${slot}`)
        continue
      }
      if (!open) throw new DiagnosticError("HAMUR_E2307", `${named} has a ${slot}, and the template has no ?${slot}`)
      if (!isRef(value))
        throw new DiagnosticError("HAMUR_E2307", `${named} has a ${slot} that is not { type, id }, both strings`)
      const type = set.entityTypes.get(value.type)
      // A forbid whose link names no entity of the schema would never hold.
      if (!type || (type.enum && !type.enum.includes(value.id)))
        throw new DiagnosticError(
          "HAMUR_E2307",
          `${named} has ${slot} ${formatUid(value)}; the schema declares no such entity`,
        )
      policy[slot] = fill(policy[slot], value)
    }
    return { ...template, policy }
  })
}

/** The policies `links` of `defineEntities` gives one call for `resources`; without them, for every resource of the type. */
export async function linkedPolicies(
  event: HamurEvent,
  set: AuthzSet,
  principal: EntityRef,
  resourceType: string,
  resources?: readonly EntityRef[],
): Promise<AuthzSet["policies"]> {
  const source = await linkSource()
  if (!source) return []
  let refused: DiagnosticError | undefined
  const request = {
    principal,
    resourceType,
    event,
    ...(resources ? { resources: resources.map((resource) => ({ ...resource })) } : {}),
    get resource(): never {
      throw (refused = new DiagnosticError(HAMUR_E2495, {}))
    },
  }
  const links = await withinAuthz("links", event, () => source(request))
  // A source that caught the error may lack a forbid.
  if (refused) throw refused
  const linked = linkTemplates(set, links, "links of defineEntities returned")
  // A generator reads its request only once it is listed.
  if (refused) throw refused
  return linked
}

/**
 * The linked policies that can hold on one resource of a type with `ancestors`: `resource == E` holds on `E` alone, and so does
 * `resource in E` when `E` is of no ancestor type; any other scope may hold on each.
 */
export function linksByResource(
  links: AuthzSet["policies"],
  ancestors: ReadonlySet<string>,
): (resource: EntityRef) => AuthzSet["policies"] {
  const anywhere: AuthzSet["policies"][number][] = []
  const byResource = new Map<string, AuthzSet["policies"][number][]>()
  for (const entry of links) {
    const { resource } = entry.policy
    const target = targetOf(resource)
    if (target?.kind !== "entity" || (resource.kind !== "eq" && ancestors.has(target.type))) {
      anywhere.push(entry)
      continue
    }
    const key = uidKey(target)
    const held = byResource.get(key)
    if (held) held.push(entry)
    else byResource.set(key, [entry])
  }
  return (resource) => [...anywhere, ...(byResource.get(uidKey(resource)) ?? [])]
}
