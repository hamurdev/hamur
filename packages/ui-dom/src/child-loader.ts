import { compareItemEquality } from '@hamur/ui-core/item-equality'
import {
  createTreeValueMatcher,
  getTreeUnloadedChecked,
  toggleTreeChecked,
  toggleTreeCheckedAll,
} from '@hamur/ui-core/tree'
import type { TreeCascadeValue, TreeModel } from '@hamur/ui-core'
import type { ItemEqualityComparer, TreeAnnouncement, TreeNode } from '@hamur/ui-core'

/**
 * `loadChildren` with an AbortSignal, shared by Tree and Treegrid: one load per parent, aborted
 * when a newer one starts or the widget asks, the parents that loaded, loaded empty or failed, and
 * the status announcements of each step. The widget turns `onChange` and `onEmptied` into renders.
 */

/** A list of values compared with the widget's comparer. */
export class ValueList {
  values: unknown[] = []

  constructor(private readonly getComparer: () => ItemEqualityComparer) {}

  has(value: unknown) {
    const comparer = this.getComparer()
    return this.values.some((entry) => compareItemEquality(entry, value, comparer))
  }

  add(value: unknown) {
    if (!this.has(value)) {
      this.values = [...this.values, value]
    }
  }

  delete(value: unknown) {
    const comparer = this.getComparer()
    const next = this.values.filter((entry) => !compareItemEquality(entry, value, comparer))
    const changed = next.length !== this.values.length
    this.values = next
    return changed
  }
}

interface Selection {
  model: TreeModel
  value: unknown[]
  enabled?: boolean
  cascadeValue: TreeCascadeValue
}

type SelectionAction = (current: Selection, loaded: boolean) => unknown[] | undefined

export function toggleBranch(itemValue: unknown, force?: boolean): SelectionAction {
  return (current, loaded) => toggleTreeChecked({ ...current, itemValue, force: loaded || force })
}

export function checkRange(items: unknown[], base: unknown[]): SelectionAction {
  return (current, loaded) => {
    let value = loaded ? current.value : base
    for (const itemValue of items) {
      value = toggleTreeChecked({ ...current, value, itemValue, force: true }) ?? value
    }
    return value.slice()
  }
}

export function countChecked({ checked }: { checked: ReadonlyMap<TreeNode, string> | null }) {
  let count = 0
  checked?.forEach((state) => {
    if (state === 'checked') count++
  })
  return count
}

export const selectAllBranches: SelectionAction = (current, loaded) =>
  toggleTreeCheckedAll({ ...current, force: loaded || undefined })

export interface ChildLoaderParams {
  getSelection(): Selection
  isItemEqualToValue: ItemEqualityComparer
  loadChildren?:
    | ((
        item: any,
        options: { signal: AbortSignal },
      ) => Promise<readonly unknown[] | void> | unknown)
    | undefined
  onLoadChildrenError?: ((item: any, error: unknown) => void) | undefined
  /** The name the announcements read for a parent. */
  getName(node: TreeNode): string
  announce(announcement: TreeAnnouncement): void
  /** A load started, ended or failed: what the parents render changed. */
  onChange(): void
  /** A parent loaded no children: it is a leaf now, so the model changed. */
  onEmptied(): void
  /** The children of `value` the app renders, once the expansion committed. */
  getRenderedCount(value: unknown): number
}

interface ChildLoad {
  value: unknown
  controller: AbortController
  result?: Promise<number | null>
}

export class ChildLoader {
  readonly #loads = new Set<ChildLoad>()
  readonly errors: ValueList
  readonly emptied: ValueList
  readonly loaded: ValueList

  constructor(private readonly getParams: () => ChildLoaderParams) {
    const comparer = () => this.getParams().isItemEqualToValue
    this.errors = new ValueList(comparer)
    this.emptied = new ValueList(comparer)
    this.loaded = new ValueList(comparer)
  }

  /** Whether opening the parent loads its children first: they are not known and never loaded. */
  canLoad(node: TreeNode) {
    return (
      Boolean(this.getParams().loadChildren) &&
      node.children === null &&
      !this.loaded.has(node.value)
    )
  }

  #lifetime = 0

  /** Recheck the live parent after loading, before committing an expansion. */
  expand<Reason extends string>(
    node: TreeNode,
    reason: Reason,
    event: Event | undefined,
    read: () => {
      disabled: boolean
      getExpanded(): readonly unknown[]
      commitExpanded(
        next: unknown[],
        reason: Reason,
        event: Event | undefined,
        extra: { item: unknown; open: true },
      ): boolean
    },
    needsLoad: boolean,
  ) {
    const lifetime = this.#lifetime
    const open = (parent: TreeNode, count?: number) => {
      const latest = read()
      const current = latest.getExpanded()
      const item = parent.value
      if (count !== undefined) {
        if (
          parent.children === undefined ||
          (reason !== 'none' && (latest.disabled || parent.disabled))
        )
          return
        if (createTreeValueMatcher(current, this.getParams().isItemEqualToValue)(item)) return
      }
      if (!latest.commitExpanded([...current, item], reason, event, { item, open: true })) return
      if (lifetime !== this.#lifetime) return
      if (count !== undefined) this.announceLoaded(parent, count)
      else {
        const params = this.getParams()
        params.announce({ type: 'expanded', name: params.getName(parent) })
      }
    }
    if (!needsLoad) return open(node)
    if (this.isLoading(node.value)) return
    void this.load(node).then((count) => {
      if (!count || lifetime !== this.#lifetime) return
      const parent = this.getParams().getSelection().model.find(node.value)
      if (parent) open(parent, count)
    })
  }

  /** Tree and Treegrid expand known siblings immediately, then only those still closed. */
  expandSiblings(
    siblings: TreeNode[],
    event: Event,
    read: () => {
      disabled: boolean
      getExpanded(): readonly unknown[]
      commitExpanded(
        next: unknown[],
        reason: 'keyboard',
        event: Event,
        extra: { items: unknown[] },
      ): boolean
    },
    needsLoad = (node: TreeNode) => this.canLoad(node),
  ) {
    if (!siblings.length || read().disabled) return
    const lifetime = this.#lifetime
    const now: unknown[] = []
    const later: TreeNode[] = []
    for (const sibling of siblings) {
      if (needsLoad(sibling)) later.push(sibling)
      else now.push(sibling.value)
    }
    const expand = (items: unknown[]) => {
      const current = read()
      return current.commitExpanded([...current.getExpanded(), ...items], 'keyboard', event, {
        items,
      })
    }
    if (now.length && !expand(now)) return
    const announce = (count: number) => {
      if (count) this.getParams().announce({ type: 'expandedSiblings', count })
    }
    if (!later.length) return announce(now.length)
    void Promise.all(later.map((sibling) => this.load(sibling))).then((counts) => {
      if (lifetime !== this.#lifetime || read().disabled) return
      const params = this.getParams()
      const open = createTreeValueMatcher(read().getExpanded(), params.isItemEqualToValue)
      const { model } = params.getSelection()
      const items: unknown[] = []
      later.forEach(({ value }, index) => {
        if (!counts[index] || open(value)) return
        const node = model.find(value)
        if (node && !node.disabled && node.children !== undefined) items.push(node.value)
      })
      announce(now.length + (items.length && expand(items) ? items.length : 0))
    })
  }

  select(
    compute: SelectionAction,
    commit: (next: unknown[]) => void,
    needsLoad = (node: TreeNode) => this.canLoad(node),
  ) {
    const lifetime = this.#lifetime
    const apply = (loaded: boolean): boolean => {
      const current = this.getParams().getSelection()
      if (current.enabled === false) return false
      const next = compute(current, loaded)
      if (!next) return false
      if (current.cascadeValue === 'leaves' && this.getParams().loadChildren) {
        const { model, value } = current
        const previous = new Set(getTreeUnloadedChecked(model, value))
        const pending = getTreeUnloadedChecked(model, next).filter(
          (node) => !previous.has(node) && needsLoad(node),
        )
        if (pending.length) {
          const loads = pending.map((node) => this.#active(node.value)?.result ?? this.load(node))
          void Promise.all(loads).then((counts) => {
            if (counts.includes(null)) return
            // Wait for the application to render the loaded children.
            setTimeout(() => {
              if (lifetime !== this.#lifetime) return
              const latest = this.getParams().getSelection().model
              if (
                pending.some((node) => {
                  const parent = latest.find(node.value)
                  return (
                    !parent || parent.disabled || !parent.selectable || parent.children === null
                  )
                })
              )
                return
              apply(true)
            }, 0)
          })
          return true
        }
      }
      commit(next)
      return true
    }
    return apply(false)
  }

  #active(value: unknown) {
    if (value === undefined) return
    for (const load of this.#loads) {
      if (
        load.value !== undefined &&
        compareItemEquality(load.value, value, this.getParams().isItemEqualToValue)
      )
        return load
    }
  }

  isLoading(value: unknown) {
    return Boolean(this.#active(value))
  }

  hasError(value: unknown) {
    return this.errors.has(value)
  }

  /** Detach before notifying abort listeners, which can request the parent again. */
  abort(value: unknown) {
    let load = this.#active(value)
    if (!load) return false
    // A changed comparer may now identify several pending requests as the same parent.
    const canceled = []
    do {
      this.#loads.delete(load)
      canceled.push(load.controller)
      load = this.#active(value)
    } while (load)
    for (const controller of canceled) controller.abort()
    this.getParams().onChange()
    return true
  }

  /** Loads the children of a parent; resolves with their number, `-1` when unknown, or `null`. */
  load(node: TreeNode): Promise<number | null> {
    const params = this.getParams()
    const value = node.value
    if (this.abort(value)) {
      const retry = this.#active(value)?.result
      if (retry) return retry
    }
    const controller = new AbortController()
    const load: ChildLoad = { value, controller }
    this.#loads.add(load)
    this.errors.delete(value)
    params.onChange()
    const name = params.getName(node)
    params.announce({ type: 'loading', name })
    let result: unknown
    try {
      result = params.loadChildren!(value, { signal: controller.signal })
    } catch (error) {
      result = Promise.reject(error)
    }
    const finish = () => {
      if (controller.signal.aborted) return null
      this.#loads.delete(load)
      const latest = this.getParams()
      if (latest.getSelection().model.find(value)) return latest
      latest.onChange()
      return null
    }
    load.result = Promise.resolve(result).then(
      (children) => {
        const latest = finish()
        if (!latest) return null
        this.loaded.add(value)
        const count = Array.isArray(children) ? children.length : null
        if (count === 0) {
          this.emptied.add(value)
          latest.onEmptied()
          latest.announce({ type: 'empty', name })
          return 0
        }
        latest.onChange()
        return count ?? -1
      },
      (error) => {
        const latest = finish()
        if (!latest) return null
        this.errors.add(value)
        latest.onChange()
        latest.onLoadChildrenError?.(value, error)
        latest.announce({ type: 'loadError', name })
        return null
      },
    )
    return load.result
  }

  /** Announces a load that opened its parent; `-1` counts the children once they render. */
  announceLoaded(node: TreeNode, count: number) {
    const params = this.getParams()
    const name = params.getName(node)
    if (count >= 0) {
      params.announce({ type: 'loaded', name, count })
      return
    }
    const lifetime = this.#lifetime
    setTimeout(() => {
      if (lifetime !== this.#lifetime) return
      const latest = this.getParams()
      latest.announce({ type: 'loaded', name, count: latest.getRenderedCount(node.value) })
    }, 0)
  }

  /** Aborts every load. */
  dispose() {
    this.#lifetime += 1
    for (const load of this.#loads) {
      load.controller.abort()
    }
    this.#loads.clear()
  }
}
