import type { ValidationContext } from "../validation-context.ts"

export const section = "5.7.3"

export function check(context: ValidationContext): void {
  for (const scope of context.scopes) {
    for (const { node, siblings } of scope.directives) {
      if (siblings.length < 2 || siblings[0] !== node) continue
      for (const [name, same] of Map.groupBy(siblings, (directive) => directive.name.value)) {
        const def = context.schema.directives.get(name)
        if (same.length < 2 || !def || def.repeatable) continue
        context.report(section, `The directive "@${name}" can only be used once at this location.`, same)
      }
    }
  }
}
