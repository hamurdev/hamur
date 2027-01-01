// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { getSidebarPrehydrationScript } from '../src/sidebar-prehydration'

/** The server HTML of an expanded sidebar: with `data-slot`, or a web page's elements. */
const FRAMEWORK = `<div data-slot="sidebar" data-open style="--sidebar-width: 256px;">
  <button data-slot="sidebar-trigger" aria-expanded="true" data-panel-open></button>
  <div data-slot="sidebar-panel" data-open></div>
  <div data-slot="sidebar-resize-handle" data-open tabindex="0"></div>
</div>`
const WEB = `<hamur-sidebar data-open style="--sidebar-width: 256px;">
  <hamur-sidebar-trigger><button aria-expanded="true" data-panel-open></button></hamur-sidebar-trigger>
  <hamur-sidebar-panel data-open></hamur-sidebar-panel>
  <hamur-sidebar-resize-handle data-open tabindex="0"></hamur-sidebar-resize-handle>
</hamur-sidebar>`

function run(html: string, script: string | null) {
  document.body.innerHTML = html
  const root = document.body.firstElementChild as HTMLElement
  const element = document.createElement('script')
  root.append(element)
  Object.defineProperty(document, 'currentScript', { value: element, configurable: true })
  try {
    // eslint-disable-next-line no-new-func
    new Function(script!)()
  } finally {
    delete (document as any).currentScript
  }
  const [trigger, panel, handle] = Array.from(root.children) as HTMLElement[]
  return {
    root,
    trigger: (trigger.localName === 'button' ? trigger : trigger.firstElementChild) as HTMLElement,
    panel,
    handle,
  }
}

const local = { storageKey: 'sb', storage: 'local' as const }

describe('getSidebarPrehydrationScript', () => {
  afterEach(() => {
    window.localStorage.removeItem('sb')
    document.body.innerHTML = ''
  })

  it.each([
    { name: 'data-slot', html: FRAMEWORK },
    { name: 'web elements', html: WEB },
  ])('writes the stored state on the parts found by $name', ({ html }) => {
    window.localStorage.setItem('sb', '{"open":false,"collapsedTo":"hidden","width":320}')
    const { root, trigger, panel, handle } = run(html, getSidebarPrehydrationScript(local))
    expect(root.style.getPropertyValue('--sidebar-width')).toBe('clamp(192px,100vw,320px)')
    for (const part of [root, panel, handle]) {
      expect(part.hasAttribute('data-open')).toBe(false)
      expect(part.hasAttribute('data-closed')).toBe(true)
      expect(part.getAttribute('data-collapsed')).toBe('hidden')
    }
    expect(panel.hasAttribute('inert')).toBe(true)
    expect(handle.hasAttribute('hidden')).toBe(true)
    expect(handle.hasAttribute('tabindex')).toBe(false)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(trigger.hasAttribute('data-panel-open')).toBe(false)
  })

  describe.each([
    { name: 'data-slot', html: FRAMEWORK },
    { name: 'web elements', html: WEB },
  ])('preserves server visibility and accessibility for $name', ({ html }) => {
    it.each([
      { stored: '{"width":320}', width: 'clamp(192px,100vw,320px)' },
      { stored: '{}', width: '256px' },
      { stored: '[]', width: '256px' },
      {
        stored: '{"open":"false","collapsedTo":"none","width":320}',
        width: 'clamp(192px,100vw,320px)',
      },
    ])('ignores missing or invalid visibility in $stored', ({ stored, width }) => {
      window.localStorage.setItem('sb', stored)
      const markup = html.replace('tabindex="0"', 'tabindex="-1"')
      const { root, trigger, panel, handle } = run(markup, getSidebarPrehydrationScript(local))
      expect(root.style.getPropertyValue('--sidebar-width')).toBe(width)
      for (const part of [root, panel, handle]) {
        expect(part.hasAttribute('data-open')).toBe(true)
        expect(part.hasAttribute('data-closed')).toBe(false)
        expect(part.hasAttribute('data-collapsed')).toBe(false)
      }
      expect(panel.hasAttribute('inert')).toBe(false)
      expect(handle.hasAttribute('hidden')).toBe(false)
      expect(handle.getAttribute('tabindex')).toBe('-1')
      expect(trigger.getAttribute('aria-expanded')).toBe('true')
      expect(trigger.hasAttribute('data-panel-open')).toBe(true)
    })
  })

  describe.each([
    {
      name: 'data-slot',
      html: FRAMEWORK,
      nested: '<hamur-sidebar><div data-slot="sidebar-panel" data-open></div></hamur-sidebar>',
    },
    {
      name: 'web elements',
      html: WEB,
      nested:
        '<div data-slot="sidebar"><hamur-sidebar-panel data-open></hamur-sidebar-panel></div>',
    },
  ])('restores $name before hydration', ({ html, nested }) => {
    it.each([
      { width: 0, bounds: { minWidth: 0 }, min: 0, expected: 0 },
      { width: 200, bounds: { minWidth: 320.4 }, min: 321, expected: 321 },
      { width: 400, bounds: { maxWidth: '320.6px' }, min: 192, expected: 320 },
      { width: 300, bounds: { minWidth: 360, maxWidth: 240 }, min: 360, expected: 360 },
      { width: 600, bounds: { maxWidth: '80vw' }, min: 192, expected: 600 },
      { width: 2000, bounds: { maxWidth: 2000 }, min: 192, expected: 2000 },
    ])('bounds $width by the viewport and pixel limits', ({ width, bounds, min, expected }) => {
      window.localStorage.setItem('sb', JSON.stringify({ width }))
      const { root } = run(html, getSidebarPrehydrationScript({ ...local, ...bounds }))
      expect(root.style.getPropertyValue('--sidebar-width')).toBe(
        `clamp(${min}px,100vw,${expected}px)`,
      )
    })

    it('leaves a panel inside a nested sidebar of the other format untouched', () => {
      window.localStorage.setItem('sb', '{"open":false,"collapsedTo":"hidden"}')
      const markup = html.replace(/<\/[^>]+>$/, nested + '$&')
      const { root, panel } = run(markup, getSidebarPrehydrationScript(local))
      expect(panel.hasAttribute('inert')).toBe(true)
      const inner = root.children[3].firstElementChild!
      expect(inner.hasAttribute('data-open')).toBe(true)
      expect(inner.hasAttribute('inert')).toBe(false)
    })
  })

  it('keeps the stored width within pixel bounds written as strings', () => {
    window.localStorage.setItem('sb', '{"open":true,"width":200}')
    const script = getSidebarPrehydrationScript({ ...local, minWidth: '320px' })
    expect(run(FRAMEWORK, script).root.style.getPropertyValue('--sidebar-width')).toBe(
      'clamp(320px,100vw,320px)',
    )
  })

  it('ignores a malformed stored `collapsedTo` and shows the prop`s', () => {
    window.localStorage.setItem('sb', '{"open":false,"collapsedTo":"none"}')
    const { root, panel } = run(
      FRAMEWORK,
      getSidebarPrehydrationScript({ ...local, collapsedTo: 'rail' }),
    )
    expect(root.getAttribute('data-collapsed')).toBe('rail')
    expect(panel.hasAttribute('inert')).toBe(false)
  })

  it('applies a stored `collapsedTo` alone to a sidebar the server rendered closed', () => {
    window.localStorage.setItem('sb', '{"collapsedTo":"hidden"}')
    const closed = FRAMEWORK.replace(/data-open/g, 'data-closed data-collapsed="rail"')
    const { root, panel } = run(closed, getSidebarPrehydrationScript(local))
    expect(root.getAttribute('data-collapsed')).toBe('hidden')
    expect(panel.hasAttribute('inert')).toBe(true)
  })

  it.each([
    { name: 'a cookie', options: { storageKey: 'sb' } },
    { name: 'no key', options: { storage: 'local' as const } },
    { name: 'a controlled open', options: { ...local, open: true } },
    { name: 'a controlled width', options: { ...local, width: 300 } },
  ])('renders no script with $name', ({ options }) => {
    expect(getSidebarPrehydrationScript(options)).toBe(null)
  })
})
