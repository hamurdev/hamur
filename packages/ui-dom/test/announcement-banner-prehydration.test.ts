// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getAnnouncementBannerCurrent, parseAnnouncementBannerStorage } from '@hamur/ui-core'
import type { AnnouncementBannerItem } from '@hamur/ui-core'
import { getAnnouncementBannerPrehydrationScript } from '../src/index'
import { getAnnouncementBannerPrehydrationScript as fromServer } from '../src/server-dom'

const KEY = 'announcement-banner'
const ITEMS: AnnouncementBannerItem[] = [
  { value: 'release' },
  { value: 'outage', priority: 2 },
  { value: 'fees', dismissible: false, priority: -1 },
]

/** Renders the banner as a server does, with its script, and runs it. */
function run(items: AnnouncementBannerItem[], { web = false } = {}) {
  const current = getAnnouncementBannerCurrent({ items, dismissed: [] })
  const open = (name: string, attrs = '') =>
    web ? `<hamur-${name} ${attrs}>` : `<div data-slot="${name}" ${attrs}>`
  const close = (name: string) => (web ? `</hamur-${name}>` : '</div>')
  document.body.innerHTML =
    open('announcement-banner') +
    open('announcement-banner-region', current === null ? 'hidden' : '') +
    items
      .map(
        ({ value }) =>
          open(
            'announcement-banner-item',
            `${web ? 'value' : 'data-value'}="${value.replaceAll('"', '&quot;')}" ${value === current ? '' : 'hidden'}`,
          ) + close('announcement-banner-item'),
      )
      .join('') +
    close('announcement-banner-region') +
    close('announcement-banner')
  const root = document.body.firstElementChild!
  const script = document.createElement('script')
  root.append(script)
  vi.spyOn(document, 'currentScript', 'get').mockReturnValue(script)
  // eslint-disable-next-line no-new-func
  new Function(getAnnouncementBannerPrehydrationScript({ items })!)()
  const region = root.firstElementChild as HTMLElement
  const shown = Array.from(region.children)
    .filter((each) => !each.hasAttribute('hidden'))
    .map((each) => each.getAttribute('data-value') ?? each.getAttribute('value'))
  return { shown, hidden: region.hasAttribute('hidden') }
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('getAnnouncementBannerPrehydrationScript', () => {
  it.each(
    [
      { name: 'nothing stored', raw: null },
      { name: 'one dismissed', raw: '["outage"]' },
      { name: 'all dismissed', raw: '["outage","release","fees"]' },
      { name: 'an unknown id', raw: '["other"]' },
      { name: 'a malformed value', raw: '{"outage":1}' },
      { name: 'no JSON', raw: '[' },
      { name: 'mixed members', raw: '[1,null,"outage"]' },
    ].flatMap((row) => [
      { ...row, web: false },
      { ...row, web: true },
    ]),
  )('shows what the primitive shows: $name, web $web', ({ raw, web }) => {
    if (raw !== null) localStorage.setItem(KEY, raw)
    const current = getAnnouncementBannerCurrent({
      items: ITEMS,
      dismissed: parseAnnouncementBannerStorage(raw) ?? [],
    })
    expect(run(ITEMS, { web })).toEqual({ shown: [current], hidden: false })
  })

  it.each([
    { web: false, dismissed: 'none' },
    { web: false, dismissed: 'inner' },
    { web: false, dismissed: 'outer' },
    { web: true, dismissed: 'none' },
    { web: true, dismissed: 'inner' },
    { web: true, dismissed: 'outer' },
  ])('preserves nested banner visibility, web $web, dismissed $dismissed', ({ web, dismissed }) => {
    const createPart = (suffix: string) => {
      const name = `announcement-banner${suffix}`
      const element = document.createElement(web ? `hamur-${name}` : 'div')
      if (!web) element.setAttribute('data-slot', name)
      return element
    }
    const createBanner = (value: string) => {
      const root = createPart('')
      const region = createPart('-region')
      const item = createPart('-item')
      item.setAttribute(web ? 'value' : 'data-value', value)
      const script = document.createElement('script')
      region.append(item)
      root.append(region, script)
      return { root, region, item, script }
    }
    const outer = createBanner('outer')
    const inner = createBanner('inner')
    outer.item.append(inner.root)
    const sibling = createPart('-item')
    sibling.setAttribute(web ? 'value' : 'data-value', 'other')
    outer.region.append(sibling)
    document.body.append(outer.root)
    localStorage.setItem('inner', dismissed === 'inner' ? '["inner"]' : '[]')
    localStorage.setItem('outer', dismissed === 'outer' ? '["outer"]' : '[]')
    const currentScript = vi.spyOn(document, 'currentScript', 'get')
    const execute = (script: HTMLScriptElement, value: string) => {
      currentScript.mockReturnValue(script)
      const source = getAnnouncementBannerPrehydrationScript({
        items: [{ value }],
        storageKey: value,
      })!
      // eslint-disable-next-line no-new-func
      new Function(source)()
    }
    execute(inner.script, 'inner')
    expect(inner.region.hidden).toBe(dismissed === 'inner')
    expect(inner.item.hidden).toBe(dismissed === 'inner')
    execute(outer.script, 'outer')
    expect(outer.region.hidden).toBe(dismissed === 'outer')
    expect(outer.item.hidden).toBe(dismissed === 'outer')
    expect(sibling.hidden).toBe(true)
    expect(inner.region.hidden).toBe(dismissed === 'inner')
    expect(inner.item.hidden).toBe(dismissed === 'inner')
  })

  it('hides the region when nothing is left, and with an empty queue', () => {
    localStorage.setItem(KEY, '["a"]')
    expect(run([{ value: 'a' }])).toEqual({ shown: [], hidden: true })
    expect(run([])).toEqual({ shown: [], hidden: true })
  })

  it('leaves the server HTML when storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(run(ITEMS)).toEqual({ shown: ['outage'], hidden: false })
  })

  it('takes any id, and cannot be closed by one', () => {
    const value = '</script><!--"\\\u2028'
    const script = getAnnouncementBannerPrehydrationScript({ items: [{ value }] })!
    expect(script.slice(script.lastIndexOf('}('))).not.toContain('<')
    localStorage.setItem(KEY, JSON.stringify([value]))
    expect(run([{ value }])).toEqual({ shown: [], hidden: true })
  })

  it.each([
    { name: 'a cookie', options: { storage: 'cookie' as const } },
    { name: 'no key', options: { storageKey: null } },
    { name: 'a controlled list', options: { dismissed: [] } },
  ])('is not there with $name', ({ options }) => {
    expect(getAnnouncementBannerPrehydrationScript({ items: ITEMS, ...options })).toBeNull()
  })

  it('is exported for servers', () => {
    expect(fromServer).toBe(getAnnouncementBannerPrehydrationScript)
  })
})
