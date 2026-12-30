import { devError } from './dev'
import { keyedStore, linkedStore, signalStore } from './keyed'
import { evaluateNames } from './names'
import { createIds, evaluateRef } from './refs'
import type { OptionDescriptor, OptionDescriptors } from './options'
import type {
  AnyBehavior,
  AnySlotDef,
  AttrEntry,
  AttrNames,
  AttrRef,
  BehaviorApi,
  BehaviorOptions,
  BehaviorSlots,
  BehaviorState,
  Capability,
  CheckRefs,
  Definition,
  KeyedInit,
  LinkedInit,
  Primitive,
  SignalInit,
  PrimitiveApi,
  PrimitiveOptions,
  PrimitiveSlots,
  PrimitiveStateInit,
  SlotBuilder,
  SlotDef,
  SlotRecord,
} from './types'

/** A state key read through `.is(key)` and `.has(key)` (rule 5). */
export function keyed<T>(initial: T): KeyedInit<T> {
  return { '~keyed': true, initial, '~store': keyedStore } as KeyedInit<T>
}

/** A state key written with keys and read through `.at(key)`, which only their readers see. */
export function signal(): SignalInit {
  return {
    '~keyed': true,
    '~signal': true,
    initial: undefined,
    '~store': signalStore,
  } as SignalInit
}

/** A state key holding another instance, read as its view (`Linked`), `undefined` until written. */
export function linked<P extends Primitive>(): LinkedInit<P> {
  return { '~keyed': true, initial: undefined, '~store': linkedStore } as never
}

export const isKeyed = (value: unknown): value is KeyedInit<unknown> =>
  typeof value === 'object' && value !== null && '~keyed' in value

export const isNames = (entry: unknown): entry is AttrNames =>
  typeof entry === 'object' && entry !== null && '~names' in entry

/**
 * The escape of a static attribute map (rule 4): a record computed from state, written only for
 * the names declared here, so the names are still known without evaluating it.
 */
export function names<St = any, Op = any, Pr = any>(
  declared: readonly string[],
  compute: (state: St, options: Op, props: Pr) => Record<string, string | undefined>,
): AttrNames<St, Op, Pr> {
  return { '~names': declared, compute, '~eval': evaluateNames } as AttrNames<St, Op, Pr>
}

/**
 * A typed id reference to another slot (rule 13): the attribute names the target part's
 * registered id, and is left out while that part is absent. `key` picks the part of a keyed slot;
 * `when` leaves it out while it returns false (a trigger names its popup only while it owns it),
 * writing `otherwise` instead when given. A list of targets names each part in order, and is left
 * out while one of them is absent.
 */
export function ref<const Target extends string, St = any, Op = any, Pr = any>(
  target: Target | readonly [Target, ...Target[]],
  key?: ((state: St) => unknown) | undefined,
  when?: (state: St, options: Op, props: Pr) => boolean,
  otherwise?: (state: St, options: Op, props: Pr) => string | undefined,
): AttrRef<Target, St> {
  const many = typeof target !== 'string'
  return {
    '~ref': many ? target[0] : target,
    ...(many && { '~refs': target }),
    key,
    when,
    otherwise,
    '~eval': evaluateRef,
    '~ids': createIds,
  } as AttrRef<Target, St>
}

export const isRef = (entry: unknown): entry is AttrRef =>
  typeof entry === 'object' && entry !== null && '~ref' in entry

/** Declares a slot. Inside `slots`, the builder passed in is the same function, typed. */
export const slot: SlotBuilder<any, any, any> = (def) => def

/** The names a static attribute map writes, without evaluating any entry. */
export const attributeNames = (map: Record<string, AttrEntry<any, any, any>>) =>
  collectAttributes(map)

// Only references need an id registry. A names escape declares all its own output keys.
function collectAttributes(
  map: SlotRecord['attrs'],
  primitive?: { '~ids'?: unknown },
  names: string[] = [],
) {
  for (const name of Object.keys(map)) {
    const entry = map[name]
    if (isNames(entry)) names.push(...entry['~names'])
    else names.push(name)
    if (primitive) primitive['~ids'] ||= (entry as { '~ids'?: unknown })['~ids']
  }
  return names
}

type MergingSlot = Omit<SlotRecord, 'names' | 'liveNames'>
type Mutable<T> = { -readonly [K in keyof T]: T[K] }

const kebab = (key: string) => key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)

/**
 * Merges a slot definition into a slot (rule 6): attributes by name (two behaviors writing one
 * name throw in development; the slot's own entry wins), `on`, `press` and `bind` in order,
 * `present` all required, `state` merged, props with a conflict error.
 */
function mergeSlot(
  primitive: string,
  slots: Record<string, MergingSlot>,
  writers: Record<string, Record<string, string>>,
  name: string,
  def: SlotDef,
  from: string | undefined,
) {
  const record = (slots[name] ??= {
    name,
    props: {},
    attrs: {},
    live: {},
    on: {},
    press: [],
    present: [],
    instant: false,
    state: [],
    bind: [],
  }) as Mutable<MergingSlot>
  for (const field of ['attrs', 'live'] as const) {
    const map = def[field]
    for (const key in map) {
      const entry = map[key]
      if (process.env.NODE_ENV !== 'production') {
        const owners = (writers[name] ??= {})
        for (const attribute of isNames(entry) ? entry['~names'] : [key]) {
          if (attribute === 'data-slot') {
            devError(
              primitive,
              `${from === undefined ? 'the' : `the behavior "${from}" on the`} ${name} slot writes "data-slot", ` +
                "which the kernel writes from the primitive's name and the slot's key (decision 90). " +
                'Leave it out; an author who wants another value sets it on the part.',
            )
          }
          const owner = owners[attribute]
          if (owner !== undefined && from !== undefined) {
            devError(
              primitive,
              `the behaviors "${owner}" and "${from}" both write "${attribute}" on the ${name} slot. ` +
                'Leave the attribute to one of them, or write it in the slot itself, which wins.',
            )
          }
          owners[attribute] = from ?? ''
        }
      }
      // The slot's own entry wins: it is evaluated after the behaviors' and takes the name.
      delete record.attrs[key]
      delete record.live[key]
      record[field][key] = entry
    }
  }
  for (const key in def.props) {
    if (process.env.NODE_ENV !== 'production' && key in record.props) {
      devError(primitive, `the ${name} slot's prop "${key}" is declared twice.`)
    }
    record.props = { ...record.props, [key]: def.props[key] }
  }
  for (const type in def.on) {
    ;(record.on[type] ??= []).push((def.on as Record<string, any>)[type])
  }
  for (const list of ['press', 'present', 'state', 'bind'] as const) {
    if (def[list]) (record[list] as unknown[]).push(def[list])
  }
  if (def.instant) record.instant = true
}

/** Defines a primitive (01 · The primitive): a value renderers read, never a class. */
export function definePrimitive<
  const O extends OptionDescriptors = {},
  S extends object = {},
  A extends object = {},
  SL extends Record<string, AnySlotDef> = {},
  const B extends readonly AnyBehavior[] = [],
>(
  definition: Definition<O, S, A, SL, B> & CheckRefs<SL & BehaviorSlots<B>>,
): Primitive<
  O & BehaviorOptions<B>,
  S & BehaviorState<B>,
  A & BehaviorApi<B>,
  SL & BehaviorSlots<B>
> {
  const { name, uses = [] } = definition
  const options: Record<string, OptionDescriptor> = {}
  const slots: Record<string, MergingSlot> = {}
  const capabilities: Record<string, Capability> = {}
  const writers: Record<string, Record<string, string>> = {}
  const merge = (behavior?: AnyBehavior) => {
    const source = behavior ?? definition
    const descriptors = source.options
    for (const key in descriptors) {
      if (process.env.NODE_ENV !== 'production' && key in options) {
        devError(name, `the option "${key}" is declared twice.`)
      }
      options[key] = descriptors[key]
    }
    const defs = (behavior ? behavior.slots : definition.slots?.(slot)) as
      | Record<string, SlotDef>
      | undefined
    for (const key in defs) mergeSlot(name, slots, writers, key, defs[key], behavior?.name)
  }
  for (const behavior of uses) {
    merge(behavior)
    const { capability } = behavior
    if (capability) {
      if (process.env.NODE_ENV !== 'production' && capability.name in capabilities) {
        devError(name, `the capability "${capability.name}" is declared twice.`)
      }
      capabilities[capability.name] = capability
    }
  }
  merge()
  const part = kebab(name)
  // Only the final entries matter: the slot may replace a behavior's reference (rule 13).
  const primitive = { name, options, slots, capabilities, definition, '~ids': undefined }
  for (const slotName in slots) {
    const record = slots[slotName] as Mutable<SlotRecord>
    record.names = collectAttributes(record.attrs, primitive, ['data-slot'])
    record.liveNames = collectAttributes(record.live, primitive)
    const key = kebab(slotName)
    // Decision 90: the name alone on the root and on a slot named like it (Toast's `toast`).
    record.attrs = {
      'data-slot': key === 'root' || key === part ? part : `${part}-${key}`,
      ...record.attrs,
    }
  }
  return primitive as never
}

/** A slot's `data-slot` (decision 90) as props, for an element a renderer writes by hand. */
export const slotMark = (primitive: { slots: object }, slot: string) => ({
  'data-slot': (primitive.slots as Record<string, SlotRecord>)[slot].attrs['data-slot'] as string,
})

/**
 * Merges behaviors into a primitive again by rule 6 (rule 14): a new primitive whose instances have
 * the base's behaviors and these; the base is unchanged. `name` names the new primitive (its
 * renderers' component name), the base's by default. Public in BN-454.
 */
export function extend<P extends Primitive, const B extends readonly AnyBehavior[]>(
  primitive: P,
  behaviors: B,
  name: string = primitive.name,
): Primitive<
  PrimitiveOptions<P> & BehaviorOptions<B>,
  PrimitiveStateInit<P> & BehaviorState<B>,
  PrimitiveApi<P> & BehaviorApi<B>,
  PrimitiveSlots<P> & BehaviorSlots<B>
> {
  const { definition } = primitive
  return definePrimitive({
    ...definition,
    name,
    uses: [...(definition.uses ?? []), ...behaviors],
  }) as never
}
