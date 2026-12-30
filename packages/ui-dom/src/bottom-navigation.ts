import {
  BOTTOM_NAVIGATION_DEFAULTS,
  BOTTOM_NAVIGATION_HEIGHT,
  BOTTOM_NAVIGATION_ROOTS_WARNING,
  createBottomNavigationScrollState,
  expandBottomNavigationScroll,
  getBottomNavigationLinkWarnings,
  getBottomNavigationWarnings,
  isBottomNavigationKeyboardOpen,
  reduceBottomNavigationScroll,
} from '@hamur/ui-core'
import type {
  BottomNavigationCollapseOnScroll,
  BottomNavigationScrollInput,
  BottomNavigationScrollState,
} from '@hamur/ui-core'
import { defineOptions, definePrimitive, opt, ref } from '@hamur/ui-core/primitive/index'
import type {
  AnyInstance,
  PartContext,
  PartTree,
  ResolvedOptions,
} from '@hamur/ui-core/primitive/index'
import { addEventListener } from '@hamur/ui-utils/addEventListener'
import { ownerDocument, ownerWindow } from '@hamur/ui-utils/owner'
import { activeElement, closest, getTarget } from '@hamur/ui-utils/shadowDom'
import { warn } from '@hamur/ui-utils/warn'
import { resolveKeyboardInputTarget } from './drawer-touch'
import { moveLinkRowFocus } from './link-row'
import { tabbable } from './popups/tabbable'
import { Timeout } from './popups/timeout'
import { readText } from './read-text'
import { readScroll, watchScroll } from './scroll-direction'

export type BottomNavigationScrollContainer = Element | null | (() => Element | null)

const bottomNavigationOptions = /* @__PURE__ */ defineOptions({
  collapseOnScroll: /* @__PURE__ */ opt.enum(['never', 'down', 'up'] as const, {
    default: BOTTOM_NAVIGATION_DEFAULTS.collapseOnScroll,
    doc: 'Whether the bar collapses (`data-collapsed`) when the content scrolls down, or up for content\naligned to the bottom such as a chat. It expands again on a scroll back, at either end, when\nfocus enters it, on a press inside it and when the active Link changes.',
  }),
  scrollContainer: /* @__PURE__ */ opt.value<BottomNavigationScrollContainer | undefined>({
    doc: "The element whose scroll `collapseOnScroll` follows, or a function returning it. The\ndocument's scrolling element by default.",
  }),
  navigationKeys: /* @__PURE__ */ opt.boolean({
    default: BOTTOM_NAVIGATION_DEFAULTS.navigationKeys,
    doc: 'Whether Left, Right, Home and End move focus between the Items: to the Link, or to the first\nfocusable element of an Item without one.',
  }),
})

export type BottomNavigationOptions = ResolvedOptions<typeof bottomNavigationOptions>

export interface BottomNavigationView {
  readonly collapsed: boolean
  readonly keyboardOpen: boolean
}

export interface BottomNavigationItemView {
  readonly active: boolean
  /** The bound Labels and Badges: the Link names them only while there is one. */
  readonly labels: number
  readonly badges: number
}

const on = (flag: unknown) => (flag ? '' : undefined)

const ITEM_SLOT = 'bottom-navigation-item'
const LINK_SLOT = 'bottom-navigation-item-link'
const ROOT = '[data-slot="bottom-navigation"]'
const ITEM = `[data-slot="${ITEM_SLOT}"]`
const LINK = `[data-slot="${LINK_SLOT}"]`
const ACTIVE_LINK = `${LINK}[data-active]`

/** The Root's Items, in order: those whose closest Root is this one. */
const itemsOf = (root: Element) =>
  Array.from(root.querySelectorAll<HTMLElement>(ITEM)).filter(
    (each) => closest(each, ROOT) === root,
  )

/** What the keys focus in an Item: its Link, else its first tabbable element (a trigger). */
const targetOf = (item: HTMLElement) =>
  item.querySelector<HTMLElement>(LINK) ?? (tabbable(item)[0] as HTMLElement | undefined) ?? null

const roots = new WeakMap<
  Document,
  { heights: Map<HTMLElement, string>; value: string; priority: string; written: string }
>()

export interface BottomNavigationApi {
  /** The Root's element (its `bind`): the height variable, the scroll, the keyboard and the checks. */
  attachRoot(element: Element): () => void
  /** The arrow keys, Home and End between the Items. */
  rootKeyDown(event: KeyboardEvent, element: Element): void
}

function createRootApi(context: {
  instance: AnyInstance
  state: object
  options: object
  set(key: string, value: unknown): void
}): BottomNavigationApi {
  const { instance } = context
  const state = context.state as BottomNavigationView
  const options = context.options as BottomNavigationOptions
  const set = (key: string, value: unknown) => context.set(key, value)
  return {
    attachRoot(element) {
      const root = element as HTMLElement
      const doc = ownerDocument(root)
      const win = ownerWindow(root)
      const stops: (() => void)[] = []
      const html = doc.documentElement
      const { style } = html
      const name = BOTTOM_NAVIGATION_HEIGHT
      const shared = roots.get(doc) ?? {
        heights: new Map<HTMLElement, string>(),
        value: style.getPropertyValue(name),
        priority: style.getPropertyPriority(name),
        written: '',
      }
      roots.set(doc, shared)
      const { heights } = shared
      heights.set(root, '0px')
      if (process.env.NODE_ENV !== 'production' && heights.size > 1) {
        warn(BOTTOM_NAVIGATION_ROOTS_WARNING)
      }

      const write = () => {
        // Only the most recently attached Root owns the document variable.
        const value = [...heights.values()].at(-1)
        if (
          shared.written &&
          (style.getPropertyValue(name) !== shared.written || style.getPropertyPriority(name))
        ) {
          return
        }
        if (value === undefined) style.setProperty(name, shared.value, shared.priority)
        else {
          shared.written = value
          style.setProperty(name, value)
        }
      }
      let height = 0
      const measure = () => {
        if (state.collapsed) return
        height = root.offsetHeight
        heights.set(root, `${height}px`)
        write()
      }
      const Observer = (win as typeof globalThis).ResizeObserver
      if (Observer) {
        const observer = new Observer(measure)
        observer.observe(root, { box: 'border-box' })
        stops.push(() => observer.disconnect())
      }
      stops.push(
        instance.watch((tracker) => {
          if (!instance.view(tracker).state.collapsed) measure()
        }),
      )

      let scroll: BottomNavigationScrollState | null = null
      let stopScroll: (() => void) | undefined
      const expand = () => {
        if (scroll) scroll = expandBottomNavigationScroll(scroll)
        if (state.collapsed) set('collapsed', false)
      }
      stops.push(
        instance.watch((tracker) => {
          const view = instance.view(tracker).options as BottomNavigationOptions
          const mode = view.collapseOnScroll as BottomNavigationCollapseOnScroll
          const given = view.scrollContainer
          stopScroll?.()
          stopScroll = undefined
          scroll = null
          if (state.collapsed) set('collapsed', false)
          if (mode === 'never') return
          const container = typeof given === 'function' ? given() : given
          const scroller = container ?? doc.scrollingElement ?? html
          const input = (): BottomNavigationScrollInput => ({
            collapseOnScroll: mode,
            barHeight: height,
            ...readScroll(scroller),
          })
          scroll = createBottomNavigationScrollState(input())
          stopScroll = watchScroll(scroller, () => {
            if (!scroll) return
            scroll = reduceBottomNavigationScroll(scroll, input())
            if (scroll.collapsed !== state.collapsed) set('collapsed', scroll.collapsed)
          })
        }),
        () => stopScroll?.(),
      )
      stops.push(
        addEventListener(root, 'focusin', expand),
        addEventListener(root, 'pointerdown', expand),
      )

      let width = win.innerWidth
      let largest = win.innerHeight
      const keyboard = (focused: EventTarget | null, event?: Event) => {
        const field = resolveKeyboardInputTarget(focused)
        const editable = field !== null && !field.matches('[readonly]')
        // A window resize before focus is the new baseline, even at the same width.
        largest =
          win.innerWidth !== width || (!editable && event?.type === 'resize')
            ? win.innerHeight
            : Math.max(largest, win.innerHeight)
        width = win.innerWidth
        const viewport = win.visualViewport
        const virtual = (
          win.navigator as { virtualKeyboard?: { boundingRect?: DOMRect | undefined } }
        ).virtualKeyboard
        const open = isBottomNavigationKeyboardOpen({
          editable,
          layoutHeight: win.innerHeight,
          largestLayoutHeight: largest,
          visualHeight: viewport ? viewport.height : null,
          scale: viewport ? viewport.scale : 1,
          keyboardHeight: virtual?.boundingRect?.height ?? 0,
        })
        const next = open ?? (event?.type === 'geometrychange' ? false : state.keyboardOpen)
        if (next !== state.keyboardOpen) set('keyboardOpen', next)
      }
      const read = (event?: Event) => keyboard(activeElement(doc), event)
      stops.push(
        addEventListener(doc, 'focusin', (event) => keyboard(getTarget(event))),
        addEventListener(doc, 'focusout', (event) => keyboard(event.relatedTarget)),
        addEventListener(win, 'resize', read),
      )
      if (win.visualViewport) {
        stops.push(
          addEventListener(win.visualViewport, 'resize', read),
          addEventListener(win.visualViewport, 'scroll', read),
        )
      }
      const virtual = (win.navigator as { virtualKeyboard?: EventTarget }).virtualKeyboard
      if (virtual) stops.push(addEventListener(virtual, 'geometrychange', read))
      read()

      const checks = process.env.NODE_ENV !== 'production' ? new Timeout() : undefined
      const check = () => {
        if (!checks) return
        checks.start(0, () => {
          const items = itemsOf(root)
          const active = items.filter((item) => item.querySelector(ACTIVE_LINK)).length
          for (const message of getBottomNavigationWarnings({ items: items.length, active })) {
            warn(message)
          }
        })
      }
      let current = root.querySelector(ACTIVE_LINK)
      const Mutations = (win as typeof globalThis).MutationObserver
      if (Mutations) {
        const observer = new Mutations(() => {
          const next = root.querySelector(ACTIVE_LINK)
          if (next !== current) expand()
          current = next
          check()
        })
        observer.observe(root, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ['data-active'],
        })
        stops.push(() => observer.disconnect())
      }
      check()

      return () => {
        for (const stop of stops) stop()
        checks?.clear()
        if (!heights.delete(root)) return
        if (!heights.size) roots.delete(doc)
        write()
      }
    },
    rootKeyDown(event, element) {
      if (!options.navigationKeys) return
      moveLinkRowFocus(event, element, () => itemsOf(element).map(targetOf))
    },
  }
}

/**
 * BottomNavigation as a primitive: the Root is the `nav` landmark, named by the app, and the List
 * its `ul`. While bound, the Root writes its border-box height to `--bottom-navigation-height` on
 * the document element (held while collapsed), sets `data-collapsed` from `collapseOnScroll` and
 * `data-keyboard-open` while an on-screen keyboard is open, and moves focus between the Items with
 * the arrow keys. It never makes an Item inert or hidden. The Items are
 * `bottomNavigationItemPrimitive`.
 */
export const bottomNavigationPrimitive = /* @__PURE__ */ definePrimitive({
  name: 'bottom-navigation',
  options: bottomNavigationOptions,
  state: () => ({ collapsed: false, keyboardOpen: false }),
  api: (context): BottomNavigationApi => createRootApi(context as never),
  slots: (slot) => ({
    root: slot({
      attrs: {
        'data-collapsed': (state) => on(state.collapsed),
        'data-keyboard-open': (state) => on(state.keyboardOpen),
      },
      on: { keydown: (event, part) => part.api.rootKeyDown(event, part.el) },
      bind: (el, part) => part.api.attachRoot(el),
      state: (state) => ({ collapsed: state.collapsed, keyboardOpen: state.keyboardOpen }),
    }),
    list: slot({}),
  }),
})

export const bottomNavigationTags = {
  root: 'nav',
  list: 'ul',
} as const

export interface BottomNavigationItemApi {
  /** A Link's element and its `active` prop; warns, a tick after it binds, without `href` or a name. */
  attachLink(element: Element, part: PartContext): () => void
  /** A Label or a Badge, counted while it is bound. */
  attachText(key: 'labels' | 'badges'): () => void
}

function hasNameContent(element: Element) {
  if (element.getAttribute('aria-label')?.trim() || element.getAttribute('title')?.trim())
    return true
  if (element.tagName === 'IMG' && element.getAttribute('alt')?.trim()) return true
  // Start at the children: a referenced Label names the Link even when hidden itself.
  let named = false
  const text = readText(element.childNodes, (child) => {
    if (child.getAttribute('data-slot') === 'bottom-navigation-item-badge') return true
    if (child.getAttribute('aria-label')?.trim()) named = true
    return false
  })
  return named || Boolean(text)
}

function hasLinkName(element: Element, observe: (node: Element) => void) {
  const ids = element.getAttribute('aria-labelledby')?.trim()
  if (ids) {
    const root = element.getRootNode() as Document | ShadowRoot
    for (const id of ids.split(/\s+/)) {
      const label = root.getElementById?.(id)
      if (!label) continue
      observe(label)
      if (hasNameContent(label)) return true
    }
  }
  return hasNameContent(element)
}

function watchLinkWarnings(element: Element) {
  const checks = new Timeout()
  // The Label can bind after the Link, or change without a change to the Link's props.
  const check = () =>
    checks.start(0, () => {
      observer?.disconnect()
      if (!element.isConnected) return
      observe(element)
      const facts = {
        anchor: element.tagName === 'A',
        href: element.hasAttribute('href'),
        named: hasLinkName(element, observe),
      }
      for (const message of getBottomNavigationLinkWarnings(facts)) warn(message)
    })
  const Mutations = (ownerWindow(element) as typeof globalThis).MutationObserver
  const observer = Mutations && new Mutations(check)
  const observe = (node: Element) =>
    observer?.observe(node, {
      subtree: true,
      childList: true,
      characterData: true,
      attributeFilter: [
        'id',
        'aria-label',
        'aria-labelledby',
        'aria-hidden',
        'title',
        'alt',
        'href',
      ],
    })
  check()
  return () => {
    observer?.disconnect()
    checks.clear()
  }
}

function createItemApi(context: {
  state: object
  set(key: string, value: unknown): void
}): BottomNavigationItemApi {
  const state = context.state as BottomNavigationItemView
  const set = (key: string, value: unknown) => context.set(key, value)
  return {
    attachText(key) {
      set(key, state[key] + 1)
      return () => set(key, state[key] - 1)
    },
    attachLink(element, part) {
      const stopChecks =
        process.env.NODE_ENV !== 'production' ? watchLinkWarnings(element) : undefined
      const sync = () => {
        const active = Boolean(part.props.active)
        if (active !== state.active) set('active', active)
      }
      sync()
      const stop = part.watchProps?.(sync)
      return () => {
        stop?.()
        stopChecks?.()
        if (state.active) set('active', false)
      }
    },
  }
}

const itemState = (state: BottomNavigationItemView) => ({ active: state.active })
const itemActive = { 'data-active': (state: BottomNavigationItemView) => on(state.active) }

/**
 * A BottomNavigation.Item as a primitive: the item (`li`), its Link (`aria-current="page"` while
 * `active`, named by its Label and described by its Badge once it binds), and the Icon (hidden from
 * assistive technology), the Label and the Badge, each `data-active` with the Link.
 */
export const bottomNavigationItemPrimitive = /* @__PURE__ */ definePrimitive({
  name: 'bottom-navigation-item',
  state: () => ({ active: false, labels: 0, badges: 0 }),
  api: (context): BottomNavigationItemApi => createItemApi(context as never),
  slots: (slot) => ({
    root: slot({ attrs: itemActive, state: itemState }),
    link: slot({
      props: {
        active: /* @__PURE__ */ opt.boolean({
          default: false,
          doc: 'Whether the link is the current destination: it gets `aria-current="page"`, and the link, its\nItem, Icon, Label and Badge get `data-active`.',
        }),
      },
      attrs: {
        'aria-current': (_, __, props) => (props.active ? 'page' : undefined),
        // A server cannot tell whether a Label or a Badge follows: they name it once it binds.
        'aria-labelledby': /* @__PURE__ */ ref('label', undefined, (state) => state.labels > 0),
        'aria-describedby': /* @__PURE__ */ ref('badge', undefined, (state) => state.badges > 0),
        'data-active': (_, __, props) => on(props.active),
      },
      bind: (el, part) => part.api.attachLink(el, part),
      state: (_, __, props) => ({ active: Boolean(props.active) }),
    }),
    icon: slot({ attrs: { 'aria-hidden': 'true', ...itemActive }, state: itemState }),
    label: slot({
      attrs: itemActive,
      bind: (_, part) => part.api.attachText('labels'),
      state: itemState,
    }),
    badge: slot({
      attrs: itemActive,
      bind: (_, part) => part.api.attachText('badges'),
      state: itemState,
    }),
  }),
})

export const bottomNavigationItemTags = {
  root: 'li',
  link: 'a',
  icon: 'span',
  label: 'span',
  badge: 'span',
} as const

const ACTIVE = { 'data-active': 'Present when the Link is the current destination.' }
const ITEM_PART = bottomNavigationItemPrimitive

/** The text of the docs data (`scripts/ui/docs/primitive.ts`): what the descriptors cannot hold. */
export const bottomNavigationDocs = {
  component: 'BottomNavigation',
  source: 'packages/ui-dom/src/bottom-navigation.ts',
  parts: {
    Root: {
      slot: 'root',
      export: 'BottomNavigationRoot',
      description:
        'The navigation landmark at the bottom of the screen. Name it with `aria-label` or\n`aria-labelledby` when the page has another navigation landmark.\nRenders a `<nav>` element.',
      options: true,
      attributes: {
        'data-collapsed': 'Present while the bar is collapsed by scrolling (`collapseOnScroll`).',
        'data-keyboard-open': 'Present while an on-screen keyboard is open.',
      },
      cssVariables: {
        [BOTTOM_NAVIGATION_HEIGHT]: {
          description:
            "The bar's border-box height while expanded, kept while collapsed. Written on the\ndocument element for the page's padding and scroll padding.",
          type: 'length',
        },
      },
    },
    List: {
      slot: 'list',
      export: 'BottomNavigationList',
      description: 'The list of the Items.\nRenders a `<ul>` element.',
    },
    Item: {
      slot: 'root',
      primitive: ITEM_PART,
      export: 'BottomNavigationItem',
      description:
        'One destination: its Link, or a trigger of a popup for the destinations past five.\nRenders an `<li>` element.',
      attributes: ACTIVE,
    },
    Link: {
      slot: 'link',
      primitive: ITEM_PART,
      export: 'BottomNavigationLink',
      description:
        "The link to the destination, named by its Label and described by its Badge. Use `render`\nfor a router's link.\nRenders an `<a>` element.",
      attributes: ACTIVE,
    },
    Icon: {
      slot: 'icon',
      primitive: ITEM_PART,
      export: 'BottomNavigationIcon',
      description:
        "The destination's icon, hidden from assistive technology.\nRenders a `<span>` element.",
      attributes: ACTIVE,
    },
    Label: {
      slot: 'label',
      primitive: ITEM_PART,
      export: 'BottomNavigationLabel',
      description:
        "The destination's name. It names the Link however the CSS hides it.\nRenders a `<span>` element.",
      attributes: ACTIVE,
    },
    Badge: {
      slot: 'badge',
      primitive: ITEM_PART,
      export: 'BottomNavigationBadge',
      description:
        'A count or status of the destination. It describes the Link; a change is not announced.\nRenders a `<span>` element.',
      attributes: ACTIVE,
    },
  },
}

const destination = (href: string, label: string, active?: boolean) => ({
  part: 'Item',
  children: [
    {
      part: 'Link',
      props: active ? { href, active } : { href },
      children: [
        { part: 'Icon', children: ['*'] },
        { part: 'Label', children: [label] },
      ],
    },
  ],
})

export const bottomNavigationTree: PartTree = {
  component: 'BottomNavigation',
  root: {
    part: 'Root',
    options: true,
    props: { 'aria-label': 'Main' },
    children: [
      {
        part: 'List',
        children: [
          destination('#home', 'Home', true),
          {
            part: 'Item',
            children: [
              {
                part: 'Link',
                props: { href: '#inbox' },
                children: [
                  { part: 'Icon', children: ['*'] },
                  { part: 'Label', children: ['Inbox'] },
                  { part: 'Badge', children: ['3'] },
                ],
              },
            ],
          },
          destination('#profile', 'Profile'),
        ],
      },
    ],
  },
}
