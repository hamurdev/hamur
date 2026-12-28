import type { FieldNode, SelectionSetNode } from "../ast.ts"
import type { NamedType, TypeRef } from "../schema.ts"
import { typeRefToString } from "../values.ts"
import { printValue, type FieldEntry, type ValidationContext } from "../validation-context.ts"

export const section = "5.3.2"
const MAX_COMPARISONS = 100_000

interface Path extends FieldEntry {
  parent: Path | undefined
  args: string
}

interface Group {
  first: Path
  children?: Fields
}

interface Fields {
  id: number
  names: Map<string, Map<NamedType | undefined, Group>>
  spreads: Map<Fields, Path | undefined>
  compared: Map<Fields, boolean>
}

// The path through a named fragment depends on where it was spread.
interface Origin {
  parent: Path | undefined
  outer: Origin | undefined
}

function responseName(node: FieldNode): string {
  return node.alias?.value ?? node.name.value
}

export function check(context: ValidationContext): void {
  const entries = new Map<FieldNode, FieldEntry>()
  const sets: Fields[] = []
  function fields(): Fields {
    const set: Fields = { id: sets.length, names: new Map(), spreads: new Map(), compared: new Map() }
    sets.push(set)
    return set
  }

  let comparisons = 0
  const limit = Symbol()
  function count() {
    if (!context.build && ++comparisons > MAX_COMPARISONS) throw limit
  }

  function ancestors(path: Path, origin: Origin | undefined) {
    const nodes: FieldNode[] = []
    let at: Path | undefined = path
    while (at || origin) {
      count()
      if (at) {
        nodes.push(at.node)
        at = at.parent
      } else {
        at = origin!.parent
        origin = origin!.outer
      }
    }
    return nodes
  }

  const reported = new Set<string>()
  function conflict(a: Path, b: Path, reason: string, left?: Origin, right?: Origin) {
    const x = ancestors(a, left)
    const y = ancestors(b, right)
    while (x.length > 1 && x.at(-1) === y.at(-1)) {
      x.pop()
      y.pop()
    }
    const first = x.pop()!
    const second = y.pop()!
    const pair = `${first.loc.start}:${second.loc.start}`
    if (reported.has(pair)) return
    reported.add(pair)
    for (const node of x) reason = `subfields "${responseName(node)}" conflict because ${reason}`
    context.report(
      section,
      `Fields "${responseName(first)}" conflict because ${reason}. Use different aliases on the fields to fetch both if this was intentional.`,
      [first, second],
    )
  }

  function compare(a: Path, b: Path, exclusive: boolean, left?: Origin, right?: Origin) {
    count()
    if (!exclusive && a.node.name.value !== b.node.name.value) {
      conflict(a, b, `"${a.node.name.value}" and "${b.node.name.value}" are different fields`, left, right)
    } else if (!exclusive && a.args !== b.args) {
      conflict(a, b, "they have differing arguments", left, right)
    } else if (a.def && b.def && typesConflict(context, a.def.type, b.def.type)) {
      conflict(
        a,
        b,
        `they return conflicting types "${typeRefToString(a.def.type)}" and "${typeRefToString(b.def.type)}"`,
        left,
        right,
      )
    }
  }

  // A fragment spread from only one set can join that set directly.
  const owner = new Map<string, SelectionSetNode | null>()
  const roots = new Map<SelectionSetNode, Fields>()
  const collected = new Set<SelectionSetNode>()
  function collect(set: SelectionSetNode, into: Fields, parent?: Path) {
    if (collected.has(set)) return
    collected.add(set)
    for (const node of set.selections) {
      if (node.kind === "InlineFragment") {
        collect(node.selectionSet, into, parent)
      } else if (node.kind === "FragmentSpread") {
        const fragment = context.fragment(node.name.value)
        if (!fragment) continue
        const target = roots.get(fragment.selectionSet)
        if (!target) collect(fragment.selectionSet, into, parent)
        else if (!into.spreads.has(target)) into.spreads.set(target, parent)
      } else {
        const entry = entries.get(node)!
        const name = responseName(node)
        const args = node.arguments.map((arg) => `${arg.name.value}:${printValue(arg.value, true)}`).sort()
        const path = { ...entry, parent, args: JSON.stringify(args) }
        const group = into.names.get(name) ?? new Map<NamedType | undefined, Group>()
        into.names.set(name, group)
        const type = entry.parentType?.kind === "object" ? entry.parentType : undefined
        let branch = group.get(type)
        if (branch) compare(branch.first, path, false)
        else group.set(type, (branch = { first: path }))
        if (node.selectionSet) collect(node.selectionSet, (branch.children ??= fields()), path)
      }
    }
  }

  interface Pair {
    a: Fields
    b: Fields
    exclusive: boolean
    left: Origin | undefined
    right: Origin | undefined
  }
  const pending: Pair[] = []
  // Only the two paths under comparison inherit exclusivity. A full check also covers a shape-only check.
  function schedule(a: Fields, b: Fields, exclusive: boolean, left?: Origin, right?: Origin) {
    count()
    if (a === b) return
    const first = a.id <= b.id ? a : b
    const second = first === a ? b : a
    const previous = first.compared.get(second)
    if (previous !== undefined && (!previous || exclusive)) return
    first.compared.set(second, exclusive)
    pending.push({ a, b, exclusive, left, right })
  }

  function merge(a: Fields, b: Fields, exclusive: boolean, left?: Origin, right?: Origin) {
    for (const [name, group] of a.names) {
      count()
      const other = b.names.get(name)
      if (!other) continue
      for (const [type, x] of group) {
        let pastSelf = a !== b
        for (const [target, y] of other) {
          if (!pastSelf) {
            pastSelf = x === y
            continue
          }
          const separate = exclusive || (!!type && !!target && type !== target)
          compare(x.first, y.first, separate, left, right)
          if (x.children && y.children) schedule(x.children, y.children, separate, left, right)
        }
      }
    }
    for (const [fragment, parent] of a.spreads) schedule(fragment, b, exclusive, { parent, outer: left }, right)
    if (a !== b) {
      for (const [fragment, parent] of b.spreads) schedule(a, fragment, exclusive, left, { parent, outer: right })
    }
  }

  try {
    for (const scope of context.scopes) {
      for (const { node, set } of scope.spreads) {
        const name = node.name.value
        owner.set(name, owner.has(name) && owner.get(name) !== set ? null : set)
      }
      for (const entry of scope.fields) entries.set(entry.node, entry)
    }
    for (const { definition } of context.scopes) {
      if (definition.kind === "FragmentDefinition" && owner.get(definition.name.value)) continue
      roots.set(definition.selectionSet, fields())
    }
    for (const [set, root] of roots) collect(set, root)
    for (const fragment of context.fragments) {
      if (!collected.has(fragment.selectionSet)) collect(fragment.selectionSet, fields())
    }
    for (const set of sets) merge(set, set, false)
    for (const { a, b, exclusive, left, right } of pending) {
      merge(a, b, exclusive, left, right)
    }
  } catch (error) {
    if (error !== limit) throw error
    context.report(
      section,
      `Field selection merging exceeds the limit of ${MAX_COMPARISONS} comparisons.`,
      [context.document],
      "FIELD_MERGE_LIMIT",
    )
  }
}

function typesConflict(context: ValidationContext, a: TypeRef, b: TypeRef): boolean {
  if (a.kind === "nonNull" || b.kind === "nonNull") {
    return a.kind === "nonNull" && b.kind === "nonNull" ? typesConflict(context, a.of, b.of) : true
  }
  if (a.kind === "list" || b.kind === "list") {
    return a.kind === "list" && b.kind === "list" ? typesConflict(context, a.of, b.of) : true
  }
  const typeA = context.schema.getType(a.name)
  const typeB = context.schema.getType(b.name)
  if (typeA?.kind === "scalar" || typeA?.kind === "enum" || typeB?.kind === "scalar" || typeB?.kind === "enum") {
    return a.name !== b.name
  }
  return false
}
