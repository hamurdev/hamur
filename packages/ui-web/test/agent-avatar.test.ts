import { afterEach, expect, it } from 'vitest'
import { commands } from 'vitest/browser'
import '../src/agent-avatar/index'

const server = commands as unknown as {
  renderFragment(html: string, entries: string[]): Promise<string>
}

afterEach(() => {
  document.body.innerHTML = ''
})

it.each([
  { source: 'generated', attr: '', expected: 'Ada had an error' },
  { source: 'authored', attr: ' aria-label="Ada is idle"', expected: 'Ada is idle' },
])('preserves $source label ownership across upgrade', async ({ attr, expected }) => {
  document.body.innerHTML = await server.renderFragment(
    `<hamur-agent-avatar state="idle" name="Ada"${attr}></hamur-agent-avatar>`,
    ['agent-avatar'],
  )
  const root = document.querySelector('hamur-agent-avatar')!
  await Promise.resolve()
  expect(root.getAttribute('aria-label')).toBe('Ada is idle')
  root.setAttribute('state', 'error')
  await Promise.resolve()
  expect(root.getAttribute('aria-label')).toBe(expected)
  root.setAttribute('aria-label', '   ')
  await Promise.resolve()
  expect(root.getAttribute('aria-label')).toBe('Ada had an error')
})
