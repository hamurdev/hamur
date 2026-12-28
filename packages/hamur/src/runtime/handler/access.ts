import type { Pass } from "./dispatch.ts"
import { STAGE_NAMES } from "../../pipeline/stages.ts"
import type { accessRuleOf, createAccessRules, RuleRequest } from "../../shared/route-rules.ts"
import { isCorsPreflight } from "../../server/cors.ts"
import { noteAccessRule } from "../../server/cache.ts"
import { requireBasicAuth } from "../../server/crypto/basic-auth.ts"
import { restrictByRule } from "../../server/ip-restriction.ts"
import { isPrerender } from "../../shared/prerender.ts"

/** What the access step reads: the `ipRestriction` and `basicAuth` rules of the route rules. */
export interface AccessContext {
  ipRestrictionRules: ReturnType<typeof createAccessRules<"ipRestriction">>
  basicAuthRules: ReturnType<typeof createAccessRules<"basicAuth">>
  /** The key an access rule of a path comes from, read for an error message only. */
  accessRule: (path: string) => ReturnType<ReturnType<typeof accessRuleOf>>
}

function answersPreflight({ context, mode, rewrite }: Pass) {
  if (rewrite || mode === "renderPage" || !context.routing.runsStage("routeRules")) return false
  const stages = context.order ?? STAGE_NAMES
  return stages.slice(0, stages.indexOf("routeRules")).every((name) => name === "staticFiles" || name === "middleware")
}

export function accessStep(pass: Pass, below: string | undefined, asked: RuleRequest) {
  const { event, rule } = pass
  const context = pass.context.accessContext
  const { ipRestrictionRules, basicAuthRules } = context
  const restriction =
    below === undefined || ipRestrictionRules.empty ? undefined : ipRestrictionRules.match(below, asked)
  const guard = below === undefined || basicAuthRules.empty ? undefined : basicAuthRules.match(below, asked)
  const check = async (source: "file" | "route") => {
    if (isPrerender(pass.request)) return
    const met = <T>(found: { files: T[]; route: T | false | undefined } | undefined): T[] =>
      !found ? [] : source === "file" ? found.files : found.route ? [found.route] : []
    const [ips, auths] = [met(restriction), met(guard)]
    if (below !== undefined && (ips.length || auths.length))
      noteAccessRule(event, () => {
        const { pattern, key } = context.accessRule(below) ?? {
          pattern: below,
          key: ips.length ? "ipRestriction" : "basicAuth",
        }
        return `route rule ${JSON.stringify(pattern)} ${key}`
      })
    for (const ip of ips) {
      pass.errorFormat = "api"
      restrictByRule(event, ip)
      pass.errorFormat = "page"
    }
    if (rule.cors && isCorsPreflight(event) && answersPreflight(pass)) return
    for (const auth of auths) {
      pass.errorFormat = "api"
      const credential = event.request.headers.get("authorization")
      await requireBasicAuth(event, auth)
      pass.state.basicAuthCredentials ??= new Set()
      pass.state.basicAuthCredentials.add(credential!)
      pass.errorFormat = "page"
    }
  }
  // The access rules of a path apply whoever answers it.
  const decides = (found: { files: unknown[]; route: unknown } | undefined) =>
    found !== undefined && JSON.stringify(found.files) !== JSON.stringify(found.route ? [found.route] : [])
  return {
    fileDecides: decides(restriction) || decides(guard),
    guardsFile: Boolean(restriction?.files.length || guard?.files.length),
    check,
  }
}
