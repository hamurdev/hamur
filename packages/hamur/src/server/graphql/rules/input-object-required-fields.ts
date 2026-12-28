import { firstByName, typeRefToString } from "../values.ts"
import { forEachObjectValue, type ValidationContext } from "../validation-context.ts"

export const section = "5.6.4"

export function check(context: ValidationContext): void {
  for (const scope of context.scopes) {
    for (const root of scope.values) {
      forEachObjectValue(context.schema, root.node, root.type, (value, expected) => {
        if (!expected) return
        const byName = firstByName(value.fields)
        for (const definition of expected.fields.values()) {
          if (definition.type.kind !== "nonNull" || definition.hasDefault) continue
          const field = byName.get(definition.name)
          const shown = typeRefToString(definition.type)
          if (!field) {
            context.report(
              section,
              `Field "${expected.name}.${definition.name}" of required type "${shown}" was not provided.`,
              [value],
            )
          } else if (field.value.kind === "NullValue") {
            context.report(
              section,
              `Field "${expected.name}.${definition.name}" of required type "${shown}" must not be null.`,
              [field.value],
            )
          }
        }
      })
    }
  }
}
