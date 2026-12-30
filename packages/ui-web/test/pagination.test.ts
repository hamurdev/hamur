import { afterEach, expect, it } from 'vitest'
import '../src/pagination/index'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => {
  document.body.innerHTML = ''
})

it('keeps an authored pagination name through translation and restores the fallback on removal', async () => {
  const root = document.createElement('hamur-pagination')
  document.body.append(root)
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Pagination')
  root.setAttribute('aria-label', 'Main pages')
  root.labels = { root: 'Pages' }
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Main pages')
  root.removeAttribute('aria-label')
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Pages')
  root.setAttribute('aria-labelledby', 'title')
  await tick()
  expect(root.hasAttribute('aria-label')).toBe(false)
  expect(root.getAttribute('aria-labelledby')).toBe('title')
  root.removeAttribute('aria-labelledby')
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Pages')
})

it('keeps an explicit name equal to the generated name through translation', async () => {
  const root = document.createElement('hamur-pagination')
  document.body.append(root)
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Pagination')
  root.setAttribute('aria-label', 'Pagination')
  root.labels = { root: 'Pages' }
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Pagination')
  root.removeAttribute('aria-label')
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Pages')
})

it.each(['aria-label', 'aria-labelledby'])('falls back after a blank %s', async (name) => {
  const root = document.createElement('hamur-pagination')
  document.body.append(root)
  root.setAttribute(name, 'title')
  await tick()
  expect(root.getAttribute(name)).toBe('title')
  root.setAttribute(name, '  ')
  root.labels = { root: 'Pages' }
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Pages')
})

it('restores a generated name removed just after it was claimed', async () => {
  const root = document.createElement('hamur-pagination')
  document.body.append(root)
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Pagination')
  root.setAttribute('aria-label', 'Pagination')
  root.removeAttribute('aria-label')
  await tick()
  expect(root.getAttribute('aria-label')).toBe('Pagination')
})
