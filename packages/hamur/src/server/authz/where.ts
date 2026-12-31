import { evaluate, evaluateExpression, type EntityStore } from "../../authz/evaluate.ts"
import type { Policy } from "../../authz/parse.ts"
import { NoSqlForm, residual, type Condition, type Facts, type Known } from "../../authz/residual.ts"
import { show, type ResolvedEntityType } from "../../authz/validate.ts"
import { CedarEvaluationError, uidKey, type CedarRecord, type EntityRef } from "../../authz/values.ts"
import { DiagnosticError } from "../../shared/diagnostic-link.ts"
import { HAMUR_E2309, HAMUR_E2310 } from "../../shared/diagnostics/texts/server.ts"
import { HAMUR_E1264 } from "../../shared/diagnostics/texts/build.ts"
import type { HamurEvent } from "../event.ts"
import { createSqlFragment, type SqlFragment } from "../sql-fragment.ts"
import { candidatesOf, checkAction, checkResourceType, contextOf } from "./check.ts"
import { entityDefinitions, principalFor, type AuthzSet } from "./define.ts"
import { requestEntities } from "./entities.ts"
import { linkedPolicies } from "./links.ts"
import { checkIdentifier, SqlWriter, tableOf, type TableSource } from "./table.ts"

function factsOf(
  request: { principal: EntityRef; action: EntityRef; context: CedarRecord },
  entities: EntityStore,
  resource: ResolvedEntityType,
  table: TableSource,
  types: AuthzSet["entityTypes"],
): Facts {
  const input = { ...request, resource: { type: resource.name, id: "" } }
  return {
    resource,
    scope(policy) {
      const head: Policy = { ...policy, effect: "permit", resource: { kind: "any", loc: policy.loc }, conditions: [] }
      return evaluate(input, [{ id: "", policy: head }], entities).decision === "allow"
    },
    known(expr): Known {
      try {
        return { kind: "known", value: evaluateExpression(input, expr, entities) }
      } catch (error) {
        if (!(error instanceof CedarEvaluationError)) throw error
        return { kind: "error" }
      }
    },
    lineage(uid) {
      const found = new Map([[uidKey(uid), uid]])
      for (const entity of found.values())
        for (const parent of entities.get(entity)?.parents ?? []) found.set(uidKey(parent), parent)
      return found.values()
    },
    attribute(name) {
      const attribute = resource.attributes.get(name)
      const mapped = table.attributes.get(name)
      if (!attribute || (!mapped && !attribute.required)) return undefined
      const { type } = attribute
      const element = type.kind === "set" ? type.element : type
      const entity = element.kind === "entity" ? element.name : undefined
      if (!mapped || (mapped.entity ?? entity) !== entity || (mapped.join && type.kind !== "set"))
        throw new DiagnosticError(HAMUR_E2309, {
          resource: resource.name,
          name: JSON.stringify(name),
          type: show(type),
        })
      return { ...attribute, joined: mapped.join !== undefined }
    },
    reaches: (type) =>
      table.ancestors !== undefined || !table.parents.some((parent) => types.get(parent.type)?.ancestors.has(type)),
  }
}

const LONG_TYPES = { postgres: "BIGINT", mysql: "SIGNED", sqlite: "INTEGER" } as const
const LIKE_SPECIAL = /[!%_]/g
const GLOB_SPECIAL = /[*?[]/g
/** Half of what one statement binds, on D1 for SQLite; a seek binds its values a second time there, and the query has others. */
const MOST_VALUES = { postgres: Infinity, mysql: 32_767, sqlite: 50 } as const

/** Writes a condition that an index serves and that holds on every row its policy's condition holds on. */
type Seek = () => string

/** A condition as SQL that is TRUE, FALSE or, where the policy errs, NULL: never what SQL's own AND and OR make of a NULL. */
class ConditionWriter {
  readonly #sql: SqlWriter
  readonly #resource: ResolvedEntityType
  readonly #table: TableSource
  readonly #alias: string
  readonly #types: ReadonlyMap<string, string> | undefined
  /** What a row must hold to have been an entity at all; a row that is none is never selected. */
  readonly guards = new Set<string>()

  constructor(
    sql: SqlWriter,
    resource: ResolvedEntityType,
    table: TableSource,
    alias: string,
    types: ReadonlyMap<string, string> | undefined,
  ) {
    this.#sql = sql
    this.#resource = resource
    this.#table = table
    this.#alias = alias
    this.#types = types
  }

  #own(column: string): string {
    return this.#sql.name(`${this.#alias}.${column}`)
  }

  /** The attribute's column; a Bool or Long as the value the loader reads from it. */
  #attribute(name: string): string {
    const mapped = this.#table.attributes.get(name)!
    const { type, required } = this.#resource.attributes.get(name)!
    const column = this.#own(mapped.column!)
    const value =
      type.kind === "long"
        ? this.#sql.long(column)
        : type.kind === "bool"
          ? this.#sql.bool(column, mapped.boolean === true)
          : column
    if (required) this.guards.add(`${value} IS NOT NULL`)
    else if (value !== column) this.guards.add(`(${column} IS NULL OR ${value} IS NOT NULL)`)
    return value
  }

  #neverErrs(condition: Condition): boolean {
    switch (condition.kind) {
      case "const":
        return condition.value !== null
      case "and":
      case "or":
        return this.#neverErrs(condition.left) && this.#neverErrs(condition.right)
      case "not":
        return this.#neverErrs(condition.operand)
      case "if":
        return [condition.test, condition.then, condition.else].every((part) => this.#neverErrs(part))
      case "true":
      case "compare":
      case "one":
      case "like":
        return this.#resource.attributes.get(condition.attr)!.required
      default:
        return true
    }
  }

  #long(value: bigint): string {
    return `CAST(${this.#sql.bind(value)} AS ${LONG_TYPES[this.#sql.dialect]})`
  }

  /** `value`, the text of a column or the number `SqlWriter.long` reads from it, is one of `values`. */
  #isOne(value: string, values: ReadonlyArray<string | bigint>): string {
    const longs = values.filter((one) => typeof one === "bigint")
    if (!longs.length) return this.#sql.isText(value, values as readonly string[])
    if (this.#sql.dialect !== "sqlite" || longs.length === 1)
      return `${value} IN (${longs.map((long) => this.#long(long)).join(", ")})`
    return `${value} IN (SELECT CAST(value AS INTEGER) FROM json_each(${this.#sql.bind(JSON.stringify(longs.map(String)))}))`
  }

  /** `EXISTS` over the rows of `table` whose `key` is the resource's id. */
  #exists(table: string, key: string, rest: (column: (name: string) => string) => string): string {
    const alias = `${this.#alias.replace(".", "_")}_x`
    const column = (name: string) => this.#sql.name(`${alias}.${name}`)
    const id = this.#own(this.#table.id)
    const same = `${column(key)} = ${id} AND ${this.#sql.exact(column(key))} = ${this.#sql.exact(id)}`
    return `EXISTS (SELECT 1 FROM ${this.#sql.name(table)} AS ${this.#sql.name(alias)} WHERE ${same} AND ${rest(column)})`
  }

  #in({ type, ids }: Extract<Condition, { kind: "in" }>): string {
    const parts: string[] = []
    if (type === this.#resource.name) parts.push(this.#sql.isText(this.#own(this.#table.id), ids))
    for (const parent of this.#table.parents)
      if (parent.type === type) parts.push(`COALESCE(${this.#sql.isText(this.#own(parent.column), ids)}, FALSE)`)
    const { ancestors } = this.#table
    if (ancestors && this.#resource.ancestors.has(type))
      parts.push(
        this.#exists(
          ancestors.table,
          ancestors.id,
          (column) =>
            `${this.#sql.isText(column(ancestors.type), [type])} AND ${this.#sql.isText(column(ancestors.ancestor), ids)}`,
        ),
      )
    return parts.length ? `(${parts.join(" OR ")})` : "(1 = 0)"
  }

  #like(attr: string, pattern: Extract<Condition, { kind: "like" }>["pattern"]): string {
    const { dialect } = this.#sql
    const column = this.#attribute(attr)
    const glob = dialect === "sqlite"
    const text = pattern
      .map((part) => {
        if (part.kind === "wildcard") return glob ? "*" : "%"
        return glob ? part.text.replace(GLOB_SPECIAL, "[$&]") : part.text.replace(LIKE_SPECIAL, "!$&")
      })
      .join("")
    if (!glob) return `${this.#sql.exact(column)} LIKE ${this.#sql.bindText(text)} ESCAPE '!'`
    // SQLite's GLOB stops reading at a NUL, so a value that hides its end behind one is not selected.
    this.guards.add(`instr(CAST(COALESCE(${column}, '') AS BLOB), x'00') = 0`)
    return `${this.#sql.text(column)} GLOB ${this.#sql.bindText(text)}`
  }

  #seekText(column: string, values: ReadonlyArray<string | bigint>): Seek | undefined {
    const texts = values.filter((value) => typeof value === "string")
    if (texts.length < values.length) return undefined
    return this.#sql.seekText(this.#own(column), texts, this.#types?.get(column))
  }

  /** One of `seeks` holds; `undefined` when one is missing, since its rows would be. */
  #anyOf(seeks: ReadonlyArray<Seek | undefined>): Seek | undefined {
    const all = seeks.filter((seek) => seek !== undefined)
    if (!all.length || all.length < seeks.length) return undefined
    return () => `(${all.map((seek) => seek()).join(" OR ")})`
  }

  /** Nothing is bound until the seek is written, so one that is not used leaves no value behind. */
  #seek(condition: Condition): Seek | undefined {
    switch (condition.kind) {
      case "and": {
        const left = this.#seek(condition.left)
        const right = this.#seek(condition.right)
        return left && right ? () => `(${left()} AND ${right()})` : (left ?? right)
      }
      case "or":
        return this.#anyOf([this.#seek(condition.left), this.#seek(condition.right)])
      case "compare":
        if (condition.op !== "=") return undefined
        return this.#seekText(this.#table.attributes.get(condition.attr)!.column!, [condition.value])
      case "one":
        return this.#seekText(this.#table.attributes.get(condition.attr)!.column!, condition.values)
      case "id":
        return this.#seekText(this.#table.id, condition.ids)
      case "in": {
        const { type, ids } = condition
        if (this.#table.ancestors && this.#resource.ancestors.has(type)) return undefined
        const columns = this.#table.parents.filter((parent) => parent.type === type).map(({ column }) => column)
        if (type === this.#resource.name) columns.push(this.#table.id)
        return this.#anyOf(columns.map((column) => this.#seekText(column, ids)))
      }
      default:
        return undefined
    }
  }

  /** The seek of a row that one of `permit` holds on. */
  seekAny(permit: readonly Condition[]): string[] {
    const seek = this.#anyOf(permit.map((condition) => this.#seek(condition)))
    return seek ? [seek()] : []
  }

  write(condition: Condition): string {
    switch (condition.kind) {
      case "const":
        return condition.value === null ? "(NULL AND 1 = 1)" : condition.value ? "(1 = 1)" : "(1 = 0)"
      case "and":
      case "or": {
        const { kind, left, right } = condition
        if (this.#neverErrs(left)) return `(${this.write(left)} ${kind.toUpperCase()} ${this.write(right)})`
        return kind === "and"
          ? `(CASE ${this.write(left)} WHEN TRUE THEN ${this.write(right)} WHEN FALSE THEN FALSE END)`
          : `(CASE ${this.write(left)} WHEN TRUE THEN TRUE WHEN FALSE THEN ${this.write(right)} END)`
      }
      case "not":
        return `(NOT ${this.write(condition.operand)})`
      case "if":
        return `(CASE ${this.write(condition.test)} WHEN TRUE THEN ${this.write(condition.then)} WHEN FALSE THEN ${this.write(condition.else)} END)`
      case "has":
        return `(${this.#attribute(condition.attr)} IS NOT NULL)`
      case "true":
        return this.#attribute(condition.attr)
      case "compare": {
        const column = this.#attribute(condition.attr)
        const { op, value } = condition
        if (typeof value === "string") return `(${this.#sql.isText(column, [value])})`
        return `(${column} ${op} ${this.#long(value)})`
      }
      case "one":
        return `(${this.#isOne(this.#attribute(condition.attr), condition.values)})`
      case "like":
        return `(${this.#like(condition.attr, condition.pattern)})`
      case "some": {
        const { table, key, value } = this.#table.attributes.get(condition.attr)!.join!
        const { values } = condition
        const { type } = this.#resource.attributes.get(condition.attr)!
        const long = type.kind === "set" && type.element.kind === "long"
        if (long)
          this.guards.add(
            `NOT ${this.#exists(table, key, (column) => `${column(value)} IS NOT NULL AND ${this.#sql.long(column(value))} IS NULL`)}`,
          )
        return this.#exists(table, key, (column) =>
          values
            ? this.#isOne(long ? this.#sql.long(column(value)) : column(value), values)
            : `${column(value)} IS NOT NULL`,
        )
      }
      case "id":
        return `(${this.#sql.isText(this.#own(this.#table.id), condition.ids)})`
      case "in":
        return this.#in(condition)
    }
  }
}

const constant = (text: string) => createSqlFragment(() => ({ text, values: [] }))

const isConst = (value: boolean) => (condition: Condition) => condition.kind === "const" && condition.value === value

/** What a condition reads first, when that is which resource it is: where the links of one template differ. */
function resourceOf(condition: Condition): Extract<Condition, { kind: "id" | "in" }> | undefined {
  if (condition.kind === "and") return resourceOf(condition.left)
  return condition.kind === "id" || condition.kind === "in" ? condition : undefined
}

function withIds(condition: Condition, ids: readonly string[]): Condition {
  if (condition.kind === "and") return { ...condition, left: withIds(condition.left, ids) }
  return condition.kind === "id" || condition.kind === "in" ? { ...condition, ids } : condition
}

/** One condition per policy, the links of a template joined: each would bind its own values, and D1 takes 100. */
class Conditions {
  readonly #found = new Map<string, { condition: Condition; ids: Set<string> }>()

  add(policy: string, condition: Condition): void {
    const resource = resourceOf(condition)
    const key = `${resource?.kind === "in" ? resource.type : ""} ${policy}`
    let held = this.#found.get(key)
    if (!held) this.#found.set(key, (held = { condition, ids: new Set() }))
    for (const id of resource?.ids ?? []) held.ids.add(id)
  }

  list(): Condition[] {
    return [...this.#found.values()].map(({ condition, ids }) => withIds(condition, [...ids]))
  }
}

/** The work of `authorizedWhere`, loaded at its first call. */
export async function where(
  event: HamurEvent,
  action: string,
  resourceType: string,
  options: { context?: unknown; alias?: string },
): Promise<SqlFragment> {
  const call = `authorizedWhere(${JSON.stringify(action)}, ${JSON.stringify(resourceType)})`
  const holder = (await entityDefinitions())
    .map(({ sources }) => sources as Record<string, unknown>)
    .find((sources) => Object.hasOwn(sources, resourceType))
  const table = holder && tableOf(holder[resourceType])
  if (!table) throw new DiagnosticError(HAMUR_E2310, { call, type: resourceType })
  const alias = checkIdentifier(options.alias ?? table.table, `${call}: alias`)

  const principal = await principalFor(event, action)
  if (!principal) return constant("(1 = 0)")
  const entities = await requestEntities(event)
  const { set } = entities
  checkAction(set, action)
  checkResourceType(set, action, principal, resourceType, "authorizedWhere got")
  const context = contextOf(set, action, options.context, "authorizedWhere got")
  const [found, links] = await Promise.all([
    entities.find(principal),
    linkedPolicies(event, set, principal, resourceType),
  ])
  if (!found) return constant("(1 = 0)")

  const { type, id } = set.actions[action]!
  const resource = set.entityTypes.get(resourceType)!
  const policies = candidatesOf(set, action, principal, resourceType, links)
  const outcome = await entities.settle((store) => {
    const facts = factsOf({ principal, action: { type, id }, context }, store, resource, table, set.entityTypes)
    const conditions: Record<Policy["effect"], Conditions> = { permit: new Conditions(), forbid: new Conditions() }
    for (const entry of policies) {
      try {
        const condition = residual(entry.policy, facts)
        if (condition.kind !== "const" || condition.value) conditions[entry.policy.effect].add(entry.id, condition)
      } catch (error) {
        if (error instanceof NoSqlForm)
          return {
            unsupported: {
              action: JSON.stringify(action),
              type: JSON.stringify(resourceType),
              id: JSON.stringify(entry.id),
              source: entry.source,
              use: error.message,
            },
          }
        throw error
      }
    }
    return { permit: conditions.permit.list(), forbid: conditions.forbid.list() }
  })
  if (outcome.unsupported) throw new DiagnosticError(HAMUR_E1264, outcome.unsupported)

  const { permit, forbid } = outcome
  if (!permit.length || forbid.some(isConst(true))) return constant("(1 = 0)")
  const always = permit.some(isConst(true))
  if (always && !forbid.length) return constant("(1 = 1)")
  const types = always ? undefined : await table.columnTypes()
  return createSqlFragment((dialect, firstIndex) => {
    const make = (seeks: boolean) => {
      const sql = new SqlWriter(dialect, firstIndex)
      const writer = new ConditionWriter(sql, resource, table, alias, types)
      const anyOf = (conditions: Condition[]) =>
        `(${conditions.map((condition) => `COALESCE(${writer.write(condition)}, FALSE)`).join(" OR ")})`
      const parts = [...(seeks ? writer.seekAny(permit) : []), always ? "(1 = 1)" : anyOf(permit)]
      if (forbid.length) parts.push(`NOT ${anyOf(forbid)}`)
      return { text: `(${[...parts, ...writer.guards].join(" AND ")})`, values: sql.values }
    }
    const made = make(!always)
    return firstIndex - 1 + made.values.length > MOST_VALUES[dialect] ? make(false) : made
  })
}
