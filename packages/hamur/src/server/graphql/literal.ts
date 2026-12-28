import type { ConstValueNode, Location, ValueNode } from "./ast.ts"

export class InputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "InputError"
  }
}

// Values exposed to resolvers keep Object.prototype, with each input key defined directly.
export function defineInput(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })
}

export function literalToJSON(node: ValueNode, variables?: Record<string, unknown>): unknown {
  switch (node.kind) {
    case "IntValue":
    case "FloatValue":
      return Number(node.value)
    case "StringValue":
    case "EnumValue":
    case "BooleanValue":
      return node.value
    case "NullValue":
      return null
    case "Variable":
      if (!variables) throw new InputError(`Variable "$${node.name.value}" is not allowed here.`)
      return Object.hasOwn(variables, node.name.value) ? variables[node.name.value] : undefined
    case "ListValue":
      return node.values.map((item) => literalToJSON(item, variables) ?? null)
    case "ObjectValue": {
      const out: Record<string, unknown> = {}
      for (const field of node.fields) {
        const value = literalToJSON(field.value, variables)
        if (value !== undefined) defineInput(out, field.name.value, value)
      }
      return out
    }
  }
}

function valueNode(value: unknown, loc: Location): ConstValueNode {
  if (value === null || value === undefined) return { kind: "NullValue", loc }
  if (typeof value === "boolean") return { kind: "BooleanValue", loc, value }
  if (typeof value === "string") return { kind: "StringValue", loc, value, block: false }
  if (typeof value === "number" && Number.isFinite(value))
    return { kind: Number.isSafeInteger(value) ? "IntValue" : "FloatValue", loc, value: String(value) }
  if (Array.isArray(value)) return { kind: "ListValue", loc, values: value.map((item) => valueNode(item, loc)) }
  if (typeof value !== "object") throw new InputError("Expected a JSON value for a variable in a scalar literal.")
  return {
    kind: "ObjectValue",
    loc,
    fields: Object.entries(value).map(([name, item]) => ({
      kind: "ObjectField",
      loc,
      name: { kind: "Name", loc, value: name },
      value: valueNode(item, loc),
    })),
  }
}

export type VariableNodes = Map<string, ConstValueNode | { error: unknown }>

export function constantLiteral(
  node: ValueNode,
  variables: Record<string, unknown>,
  nodes: VariableNodes,
): ConstValueNode {
  switch (node.kind) {
    case "Variable": {
      const key = node.name.value
      let value = nodes.get(key)
      if (!value) {
        try {
          value = valueNode(Object.hasOwn(variables, key) ? variables[key] : null, node.loc)
        } catch (error) {
          value = { error }
        }
        nodes.set(key, value)
      }
      if ("error" in value) throw value.error
      return value.loc === node.loc ? value : { ...value, loc: node.loc }
    }
    case "ListValue":
      return { ...node, values: node.values.map((value) => constantLiteral(value, variables, nodes)) }
    case "ObjectValue":
      return {
        ...node,
        fields: node.fields.flatMap((field) => {
          const value = field.value
          if (value.kind === "Variable" && !Object.hasOwn(variables, value.name.value)) return []
          return [{ ...field, value: constantLiteral(value, variables, nodes) }]
        }),
      }
    default:
      return node
  }
}
