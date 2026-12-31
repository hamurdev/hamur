import { afterEach, expect, it, vi } from 'vitest'
import { commands } from 'vitest/browser'
import '../src/field/index'
import '../src/segment-group/index'
import '../src/radio-group'
import '../src/radio'
import '../src/checkbox-group'
import '../src/checkbox'

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

it.each(['radio', 'checkbox'])('restores the %s group selection on reset', async (kind) => {
  const group = 'hamur-' + kind + '-group'
  const item = 'hamur-' + kind
  document.body.innerHTML = `<form><${group} ${kind === 'radio' ? 'name="size" value="m"' : ''}>
    <${item} value="m"></${item}><${item} value="l"></${item}>
    </${group}></form>`
  await tick()
  const items = document.querySelectorAll<HTMLElement>(item)
  items[1].click()
  await tick()
  expect(items[1].getAttribute('aria-checked')).toBe('true')
  document.querySelector('form')!.reset()
  await tick()
  expect(items[1].getAttribute('aria-checked')).toBe('false')
  expect(items[0].getAttribute('aria-checked')).toBe(String(kind === 'radio'))
})

const tick = () => new Promise((resolve) => setTimeout(resolve))

const groups = [
  { group: 'hamur-radio-group', item: 'hamur-radio' },
  { group: 'hamur-segment-group', item: 'hamur-segment-group-item' },
]

it.each(groups)(
  'honors a $group value property over markup and resets the form',
  async ({ group, item }) => {
    const template = document.createElement('template')
    template.innerHTML = `<form><${group} aria-label="Size" name="size" value="s">
    <${item} value="s">Small</${item}><${item} value="m">Medium</${item}>
    <${item} value="l">Large</${item}>
  </${group}></form>`
    const host = template.content.querySelector<HTMLElement & { value: string }>(group)!
    host.value = 'm'
    document.body.append(template.content)
    const form = document.querySelector('form')!
    const changed = vi.fn()
    host.addEventListener('valuechange', changed)
    await tick()
    expect(new FormData(form).get('size')).toBe('m')
    host.value = 'l'
    await tick()
    expect(new FormData(form).get('size')).toBe('l')
    expect(changed).not.toHaveBeenCalled()
    form.reset()
    await tick()
    expect(new FormData(form).get('size')).toBe('m')
  },
)

it.each(groups)(
  'restores the Field name on $group after edits and reconnects',
  async ({ group, item }) => {
    const observe = vi.spyOn(MutationObserver.prototype, 'observe')
    document.body.innerHTML = `<hamur-field>
    <hamur-field-label><label id="view">View</label></hamur-field-label>
    <span id="custom">Time scale</span>
    <${group} aria-labelledby="custom"><${item}>Day</${item}></${group}>
  </hamur-field>`
    const host = document.querySelector(group)!
    const field = host.parentElement!
    await tick()
    expect(host).toHaveAttribute('aria-labelledby', 'custom')
    host.setAttribute('aria-labelledby', '  ')
    await tick()
    expect(host).toHaveAttribute('aria-labelledby', 'view')
    host.setAttribute('aria-labelledby', '')
    await tick()
    expect(host).toHaveAttribute('aria-labelledby', 'view')
    host.setAttribute('aria-labelledby', 'custom')
    await tick()
    expect(host).toHaveAttribute('aria-labelledby', 'custom')
    host.removeAttribute('aria-labelledby')
    await tick()
    expect(host).toHaveAttribute('aria-labelledby', 'view')

    const index = observe.mock.calls.findIndex(
      ([target, config]) => target === host && config?.attributeFilter?.includes('aria-labelledby'),
    )
    expect(index).toBeGreaterThanOrEqual(0)
    const observer = observe.mock.contexts[index]
    if (!(observer instanceof MutationObserver)) throw new Error('Missing label observer')
    const disconnect = vi.spyOn(observer, 'disconnect')
    host.remove()
    await tick()
    expect(disconnect).toHaveBeenCalled()
    host.setAttribute('aria-labelledby', 'custom')
    field.append(host)
    await tick()
    expect(host).toHaveAttribute('aria-labelledby', 'custom')
    host.removeAttribute('aria-labelledby')
    await tick()
    expect(host).toHaveAttribute('aria-labelledby', 'view')

    const replacement = document.createElement('hamur-field-label')
    replacement.innerHTML = '<label id="updated">Calendar view</label>'
    field.querySelector('hamur-field-label')!.replaceWith(replacement)
    await tick()
    expect(host).toHaveAttribute('aria-labelledby', 'updated')
  },
)

it.each(groups)('replaces the server Field label on $group after upgrade', async ({ group }) => {
  const server = commands as unknown as {
    renderFragment(html: string, entries: string[]): Promise<string>
  }
  document.body.innerHTML = await server.renderFragment(
    `<hamur-field>
      <hamur-field-label><label id="view">View</label></hamur-field-label>
      <${group} aria-labelledby=" "></${group}>
    </hamur-field>`,
    ['field', group.slice('hamur-'.length)],
  )
  const host = document.querySelector(group)!
  await tick()
  expect(host).toHaveAttribute('aria-labelledby', 'view')
  document.querySelector('hamur-field-label')!.remove()
  await tick()
  expect(host).not.toHaveAttribute('aria-labelledby')
})
