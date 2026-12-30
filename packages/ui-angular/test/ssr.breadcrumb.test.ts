import { Component, signal } from '@angular/core'
import { expect, it } from 'vitest'
import { Breadcrumb } from '../src/breadcrumb'
import { appMarkup, hydrate, putServerHtml, serverRender } from './ssr/harness'

it('keeps the breadcrumb name across server rendering, hydration and blank label updates', async () => {
  const name = signal('   ')
  @Component({
    selector: 'app-root',
    imports: [Breadcrumb],
    template: `
      <h2 id="heading">Location</h2>
      <nav hamurBreadcrumbRoot aria-label="   " [labels]="{ root: 'Trail' }"></nav>
      <nav hamurBreadcrumbRoot [attr.aria-label]="name()"></nav>
      <nav hamurBreadcrumbRoot aria-label=" " aria-labelledby="heading"></nav>
      <nav hamurBreadcrumbRoot aria-label="Route"></nav>
      <nav hamurBreadcrumbRoot aria-label=" " [attr.aria-labelledby]="heading"></nav>
    `,
  })
  class Root {
    name = name
    heading = 'heading'
  }

  const server = await serverRender(Root)
  expect(server.messages).toEqual([])
  putServerHtml(server.html)
  const nodes = [...document.querySelectorAll('nav')]
  expect(nodes.map((node) => node.getAttribute('aria-label'))).toEqual([
    'Trail',
    'Breadcrumb',
    null,
    'Route',
    null,
  ])
  expect(nodes[2].getAttribute('aria-labelledby')).toBe('heading')
  expect(nodes[4].getAttribute('aria-labelledby')).toBe('heading')
  const hydrated = await hydrate(Root, null)
  try {
    expect(hydrated.messages).toEqual([])
    expect(hydrated.firstRender).toBe(appMarkup(server.html))
    expect(document.querySelectorAll('nav')[1]).toBe(nodes[1])
    name.set('Section')
    hydrated.app.tick()
    expect(nodes[1].getAttribute('aria-label')).toBe('Section')
    name.set('')
    hydrated.app.tick()
    expect(nodes[1].getAttribute('aria-label')).toBe('Breadcrumb')
  } finally {
    hydrated.destroy()
  }
})
