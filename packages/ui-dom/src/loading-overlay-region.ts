import { INERT_MARKER } from './server-base'

/** The focus a blocked region took, and the decision where it goes back to. */
export interface Hold {
  /** The element that had it and all that was around it. */
  path: (Node | null)[]
  /** The hold of a region given back inside, which this decision passes the focus on to. */
  next?: Hold | null
  give(): boolean | undefined
}

export interface Region {
  waiting?: Set<() => void> | undefined
  hold?: Hold | null
  isBlocked(): boolean
  /** Decides where `hold` goes; while the region or one around it is blocked, that one keeps it. */
  settle(hold?: Hold | null): boolean
}

export const regionsByRoot = new WeakMap<Node, Region>()
export const regionsByContent = new WeakMap<Node, Region>()

const authoredInert = /* @__PURE__ */ new WeakSet<HTMLElement>()

/** Content reflects two sources of inertness. Only the author's choice survives a release. */
export const loadingContent = {
  options(host: HTMLElement) {
    if (!host.hasAttribute('data-visible')) {
      if (host.hasAttribute('inert')) authoredInert.add(host)
      else authoredInert.delete(host)
    } else if (host.hasAttribute(INERT_MARKER)) {
      authoredInert.add(host)
      host.removeAttribute(INERT_MARKER)
    }
    return { inert: authoredInert.has(host) }
  },
  changed(host: HTMLElement, name: string, value: string | null) {
    // The runtime changes inert between the block decision and the data-visible update.
    const active = regionsByContent.get(host)?.isBlocked()
    if (name !== 'inert' || active !== host.hasAttribute('data-visible')) return false
    if (value !== null) authoredInert.add(host)
    else {
      if (active) host.toggleAttribute('inert', true)
      authoredInert.delete(host)
    }
    return true
  },
}
