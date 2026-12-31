import { Component, signal } from '@angular/core'
import { expect, it } from 'vitest'
import { AgentAvatar } from '../src/agent-avatar'
import { appMarkup, hydrate, normalizeMarkup, putServerHtml, serverRender } from './ssr/harness'

it('keeps the name and status current through hydration and input changes', async () => {
  const name = signal('  ')
  const decorative = signal(false)
  @Component({
    selector: 'app-root',
    imports: [AgentAvatar],
    template: `
      <div hamurAgentAvatarRoot state="idle" name="Ada" aria-label=" "></div>
      <div
        hamurAgentAvatarRoot
        state="idle"
        name="Ada"
        [aria-label]="name()"
        [decorative]="decorative()"
      ></div>
      <div hamurAgentAvatarRoot state="idle" name="Ada" [attr.aria-label]="name()"></div>
      <div hamurAgentAvatarRoot state="idle" name="Ada" aria-labelledby="heading"></div>
      <div hamurAgentAvatarRoot state="idle" decorative></div>
    `,
  })
  class Root {
    name = name
    decorative = decorative
  }

  const server = await serverRender(Root)
  expect(server.messages).toEqual([])
  putServerHtml(server.html)
  expect(document.querySelector('[data-decorative] [role="status"]')).toBeNull()
  const nodes = [...document.querySelectorAll('[role="img"]')]
  const names = () => nodes.map((node) => node.getAttribute('aria-label'))
  expect(names()).toEqual(['Ada is idle', 'Ada is idle', 'Ada is idle', null])
  expect(nodes[3].getAttribute('aria-labelledby')).toBe('heading')
  const hydrated = await hydrate(Root, null)
  try {
    expect(hydrated.messages).toEqual([])
    expect(normalizeMarkup(hydrated.firstRender)).toBe(normalizeMarkup(appMarkup(server.html)))
    expect(document.querySelectorAll('[role="img"]')[1]).toBe(nodes[1])
    name.set('Writer')
    hydrated.app.tick()
    expect(names()).toEqual(['Ada is idle', 'Writer', 'Writer', null])
    name.set('')
    hydrated.app.tick()
    expect(names()).toEqual(['Ada is idle', 'Ada is idle', 'Ada is idle', null])
    decorative.set(true)
    hydrated.app.tick()
    expect(nodes[1].lastElementChild?.hasAttribute('hidden')).toBe(true)
    expect(nodes[1].querySelector('[role="status"]')).toBeNull()
  } finally {
    hydrated.destroy()
  }
})
