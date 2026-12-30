import * as React from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { expect, it } from 'vitest'
import { AgentAvatar } from '../src/agent-avatar'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('uses the state name for blank author attributes on the server and after hydration', async () => {
  const avatar = <AgentAvatar.Root state="idle" name="Ada" aria-labelledby="  " />
  const container = document.createElement('div')
  container.innerHTML = renderToString(avatar)
  const image = container.querySelector('[role="img"]')!
  expect(image.getAttribute('aria-label')).toBe('Ada is idle')
  const errors: unknown[] = []
  let root!: ReturnType<typeof hydrateRoot>
  await React.act(async () => {
    root = hydrateRoot(container, avatar, { onRecoverableError: (error) => errors.push(error) })
  })
  try {
    expect(container.firstElementChild).toBe(image)
    expect(errors).toEqual([])
    await React.act(() => root.render(<AgentAvatar.Root state="idle" aria-label="Assistant" />))
    expect(image.getAttribute('aria-label')).toBe('Assistant')
    await React.act(() => root.render(<AgentAvatar.Root state="done" name="Ada" aria-label="  " />))
    expect(image.getAttribute('aria-label')).toBe('Ada is done')
  } finally {
    await React.act(() => root.unmount())
  }
})
