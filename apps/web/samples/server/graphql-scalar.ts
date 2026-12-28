import { defineScalar } from "hamur/server"

export const stringList = defineScalar({
  serialize: (value: string[]) => value,
  parseValue(value) {
    if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
      throw new Error("Expected a list of strings")
    }
    return value
  },
  parseLiteral(node) {
    if (node.kind !== "ListValue") throw new Error("Expected a list of strings")
    return node.values.map((item) => {
      if (item.kind !== "StringValue") throw new Error("Expected a string")
      return item.value
    })
  },
})
