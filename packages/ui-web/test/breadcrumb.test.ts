import { afterEach, expect, it } from 'vitest'
import { commands } from 'vitest/browser'
import '../src/breadcrumb/index'

const server = commands as unknown as {
  renderFragment(html: string, entries: string[]): Promise<string>
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => {
  document.body.innerHTML = ''
})

it('follows authored breadcrumb names after upgrade and restores the current translation', async () => {
  document.body.innerHTML = await server.renderFragment(
    '<hamur-breadcrumb aria-label="Home"></hamur-breadcrumb>',
    ['breadcrumb'],
  )
  const root = document.querySelector('hamur-breadcrumb')!
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Home')
  root.setAttribute('aria-label', 'Route')
  root.labels = { root: 'Trail' }
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Route')
  root.setAttribute('aria-label', '   ')
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Trail')
  root.labels = { root: 'Path' }
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Path')
  root.setAttribute('aria-label', '   ')
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Path')
  root.setAttribute('aria-label', '   ')
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Path')
  root.removeAttribute('aria-label')
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Path')
  root.setAttribute('aria-labelledby', 'title')
  await tick()
  expect(root.hasAttribute('aria-label')).toBe(false)
  expect(root.getAttribute('aria-labelledby')).toBe('title')
  root.removeAttribute('aria-labelledby')
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Path')
})

it('keeps the generated name translatable across reconnects', async () => {
  const root = document.createElement('hamur-breadcrumb')
  document.body.append(root)
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Breadcrumb')
  root.remove()
  await tick()
  document.body.append(root)
  root.labels = { root: 'Trail' }
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Trail')
})

it.each([
  { name: 'absent', attribute: '', translated: 'Path' },
  { name: 'blank', attribute: ' aria-label="   "', translated: 'Path' },
  { name: 'explicit default', attribute: ' aria-label="Breadcrumb"', translated: 'Breadcrumb' },
])('updates SSR names ($name)', async ({ attribute, translated }) => {
  document.body.innerHTML = await server.renderFragment(
    `<hamur-breadcrumb${attribute}></hamur-breadcrumb>`,
    ['breadcrumb'],
  )
  const root = document.querySelector('hamur-breadcrumb')!
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Breadcrumb')
  root.labels = { root: 'Path' }
  await tick()
  expect(root.getAttribute('aria-label')).toBe(translated)
})

it('remembers an explicit default written while detached', async () => {
  const root = document.createElement('hamur-breadcrumb')
  document.body.append(root)
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Breadcrumb')
  root.remove()
  root.setAttribute('aria-label', 'Breadcrumb')
  await tick()
  document.body.append(root)
  root.labels = { root: 'Trail' }
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Breadcrumb')
})
