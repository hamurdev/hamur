import type {
  DocumentNode,
  FieldNode,
  FragmentDefinitionNode,
  OperationDefinitionNode,
  SelectionSetNode,
} from "./ast.ts"
import type { FieldDef, GraphQLSchema, InterfaceType } from "./schema.ts"
import { namedTypeOf } from "./values.ts"
import { ValidationError } from "./validation-context.ts"

export interface Limits {
  depth: number | false
  aliases: number | false
  cost: number | false
  listSize: number
}

const SECTION = "Operation limits"
const MAX_INTROSPECTION_LIST_DEPTH = 3
const INTROSPECTION_LISTS = new Set([
  "types",
  "directives",
  "fields",
  "interfaces",
  "possibleTypes",
  "enumValues",
  "inputFields",
  "args",
  "locations",
])
const LIST_ARGUMENTS = ["first", "last", "limit"]

function fragmentsOf(document: DocumentNode): Map<string, FragmentDefinitionNode> {
  const fragments = new Map<string, FragmentDefinitionNode>()
  for (const definition of document.definitions) {
    if (definition.kind === "FragmentDefinition" && !fragments.has(definition.name.value)) {
      fragments.set(definition.name.value, definition)
    }
  }
  return fragments
}

function isIntrospectionRoot(field: FieldNode): boolean {
  return field.name.value === "__schema" || field.name.value === "__type"
}

interface Measures {
  depth: number
  aliases: number
  introspectionDepth: number
}

const byDocument = new WeakMap<DocumentNode, Map<OperationDefinitionNode, Measures>>()

function measures(document: DocumentNode, operation: OperationDefinitionNode): Measures {
  const known = byDocument.get(document)
  if (known) return known.get(operation)!

  const fragments = fragmentsOf(document)
  const ordinary = new Map<SelectionSetNode, Measures>()
  const introspection = new Map<SelectionSetNode, Measures>()
  const empty = { depth: 0, aliases: 0, introspectionDepth: 0 }

  function measure(set: SelectionSetNode, inside = false): Measures {
    const memo = inside ? introspection : ordinary
    const cached = memo.get(set)
    if (cached) return cached
    memo.set(set, empty)
    let depth = 0
    let aliases = 0
    let introspectionDepth = 0
    for (const selection of set.selections) {
      const field = selection.kind === "Field"
      const inspecting = inside || (field && isIntrospectionRoot(selection))
      const child =
        selection.kind === "FragmentSpread" ? fragments.get(selection.name.value)?.selectionSet : selection.selectionSet
      const nested = child ? measure(child, inspecting) : empty
      const list = inspecting && field && INTROSPECTION_LISTS.has(selection.name.value)
      introspectionDepth = Math.max(introspectionDepth, nested.introspectionDepth + (list ? 1 : 0))
      aliases += nested.aliases + (field && selection.alias ? 1 : 0)
      if (inspecting) continue
      depth = Math.max(depth, nested.depth + (field ? 1 : 0))
    }
    const result = { depth, aliases, introspectionDepth }
    memo.set(set, result)
    return result
  }

  const operations = new Map<OperationDefinitionNode, Measures>()
  for (const definition of document.definitions) {
    if (definition.kind === "OperationDefinition") operations.set(definition, measure(definition.selectionSet))
  }
  byDocument.set(document, operations)
  return operations.get(operation)!
}

export function operationDepth(document: DocumentNode, operation: OperationDefinitionNode): number {
  return measures(document, operation).depth
}

export function aliasCount(document: DocumentNode, operation: OperationDefinitionNode): number {
  return measures(document, operation).aliases
}

export function checkStaticLimits(
  document: DocumentNode,
  operation: OperationDefinitionNode,
  limits: Pick<Limits, "depth" | "aliases">,
  introspection = true,
): ValidationError[] {
  const measured = measures(document, operation)
  const errors: ValidationError[] = []
  const at = [{ line: operation.loc.line, column: operation.loc.column }]
  if (limits.depth !== false && measured.depth > limits.depth) {
    errors.push(
      new ValidationError(
        `Operation depth of ${measured.depth} exceeds the limit of ${limits.depth}.`,
        at,
        SECTION,
        "DEPTH_LIMIT",
      ),
    )
  }
  if (limits.aliases !== false && measured.aliases > limits.aliases) {
    errors.push(
      new ValidationError(
        `Operation uses ${measured.aliases} aliases, which exceeds the limit of ${limits.aliases}.`,
        at,
        SECTION,
        "ALIAS_LIMIT",
      ),
    )
  }
  if (introspection && measured.introspectionDepth > MAX_INTROSPECTION_LIST_DEPTH) {
    errors.push(
      new ValidationError(
        `Introspection list depth of ${measured.introspectionDepth} exceeds the limit of ${MAX_INTROSPECTION_LIST_DEPTH}.`,
        at,
        SECTION,
        "DEPTH_LIMIT",
      ),
    )
  }
  return errors
}

// A FieldDef belongs to one loaded schema, so a reloaded schema starts with nothing kept.
const highestPrices = new WeakMap<Readonly<Record<string, number>>, WeakMap<FieldDef, number>>()

export function operationCost(
  schema: GraphQLSchema,
  document: DocumentNode,
  operation: OperationDefinitionNode,
  options: { listSize: number; cost?: Readonly<Record<string, number>>; variables?: Readonly<Record<string, unknown>> },
): number {
  const fragments = fragmentsOf(document)
  const priceOf = (key: string) => (options.cost && Object.hasOwn(options.cost, key) ? options.cost[key] : undefined)
  const variables = options.variables ?? {}
  const memo = new Map<SelectionSetNode, Map<string, number>>()
  const active = new Set<SelectionSetNode>()

  function interfaceCost(parent: InterfaceType, field: FieldDef, own: number, fallback: number): number {
    if (!options.cost) return own
    let prices = highestPrices.get(options.cost)
    if (!prices) highestPrices.set(options.cost, (prices = new WeakMap()))
    const known = prices.get(field)
    if (known !== undefined) return known
    let highest = own
    for (const object of schema.possibleTypes(parent)) {
      const implementation = object.fields.get(field.name)
      if (!implementation) continue
      const price = priceOf(`${object.name}.${field.name}`) ?? priceOf(namedTypeOf(implementation.type)) ?? fallback
      highest = Math.max(highest, price)
    }
    prices.set(field, highest)
    return highest
  }

  const listFactor = (field: FieldNode): number => {
    const name = LIST_ARGUMENTS.find((candidate) =>
      field.arguments.some((argument) => argument.name.value === candidate),
    )
    if (!name) return options.listSize
    const value = field.arguments.find((argument) => argument.name.value === name)!.value
    const size =
      value.kind === "IntValue"
        ? Number(value.value)
        : value.kind === "Variable" && Object.hasOwn(variables, value.name.value)
          ? variables[value.name.value]
          : undefined
    return typeof size === "number" && Number.isInteger(size) && size >= 0 ? size : options.listSize
  }

  const costOf = (set: SelectionSetNode, typeName: string): number => {
    const byType = memo.get(set) ?? new Map<string, number>()
    memo.set(set, byType)
    const known = byType.get(typeName)
    if (known !== undefined) return known
    if (active.has(set)) return 0
    active.add(set)
    const parent = schema.getType(typeName)
    const fields = parent?.kind === "object" || parent?.kind === "interface" ? parent.fields : undefined
    let total = 0
    for (const selection of set.selections) {
      if (selection.kind === "Field") {
        if (selection.name.value.startsWith("__")) continue
        const def = fields?.get(selection.name.value)
        if (!def) continue
        const returned = namedTypeOf(def.type)
        const returnedType = schema.getType(returned)
        const composite =
          returnedType?.kind === "object" || returnedType?.kind === "interface" || returnedType?.kind === "union"
        const fallback = composite ? 1 : 0
        const base = priceOf(`${typeName}.${def.name}`) ?? priceOf(returned) ?? fallback
        const own = parent?.kind === "interface" ? interfaceCost(parent, def, base, fallback) : base
        let children = 0
        if (selection.selectionSet && composite) {
          const unwrapped = def.type.kind === "nonNull" ? def.type.of : def.type
          children = costOf(selection.selectionSet, returned) * (unwrapped.kind === "list" ? listFactor(selection) : 1)
        }
        total += own + children
      } else if (selection.kind === "FragmentSpread") {
        const fragment = fragments.get(selection.name.value)
        if (fragment) total += costOf(fragment.selectionSet, fragment.typeCondition.name.value)
      } else {
        total += costOf(selection.selectionSet, selection.typeCondition?.name.value ?? typeName)
      }
    }
    active.delete(set)
    byType.set(typeName, total)
    return total
  }

  const root = schema.roots[operation.operation]
  return root ? costOf(operation.selectionSet, root.name) : 0
}

export function checkCost(
  schema: GraphQLSchema,
  document: DocumentNode,
  operation: OperationDefinitionNode,
  limits: Pick<Limits, "cost" | "listSize">,
  options: { cost?: Readonly<Record<string, number>>; variables?: Readonly<Record<string, unknown>> } = {},
): ValidationError | undefined {
  if (limits.cost === false) return undefined
  const cost = operationCost(schema, document, operation, { listSize: limits.listSize, ...options })
  if (cost <= limits.cost) return undefined
  return new ValidationError(
    `Operation cost of ${cost} exceeds the limit of ${limits.cost}.`,
    [{ line: operation.loc.line, column: operation.loc.column }],
    SECTION,
    "COST_LIMIT",
  )
}
