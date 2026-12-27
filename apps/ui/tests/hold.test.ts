import '@angular/compiler'
import { createInstance } from '@hamur/ui-core/primitive/index'
import { hold } from '../../ui-examples/app/own/hold'
import { busyHold } from '../../ui-examples/app/own/extend'
import { Component, getDebugNode } from '@angular/core'
import { bootstrapApplication } from '@angular/platform-browser'
import { render } from '@solidjs/web'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { createApp } from 'vue'
import { mount, unmount } from 'svelte'
import { expect, test, vi } from 'vitest'
import Angular, { Hold, Progress } from '../app/islands/angular/HoldDemo'
import React from '../../ui-examples/app/own/React'
import Solid from '../app/islands/solid/HoldDemo'
import Svelte from '../app/islands/svelte/HoldDemo.svelte'
import Vue from '../app/islands/vue/HoldDemo.vue'
import web from '../../ui-examples/app/own/Web'

@Component({
  selector: 'hold-demo',
  imports: [Hold, Progress],
  template: '<button hold [disabled]="true">Delete<span progress></span></button>',
})
class DisabledHold {}

type Mount = (host: HTMLElement, props: { disabled: boolean; onConfirm: () => void }) =>
  Promise<() => unknown> | (() => unknown)

const mounts: Record<string, Mount> = {
  React(host, props) {
    const root = createRoot(host)
    root.render(createElement(React, props))
    return () => root.unmount()
  },
  Vue(host, props) {
    const app = createApp(Vue, props)
    app.mount(host)
    return () => app.unmount()
  },
  Solid(host, props) {
    return render(() => Solid(props), host)
  },
  Svelte(host, props) {
    const app = mount(Svelte, { target: host, props })
    return () => unmount(app)
  },
  async Angular(host, props) {
    host.innerHTML = '<hold-demo></hold-demo>'
    const app = await bootstrapApplication(props.disabled ? DisabledHold : Angular)
    const directive = getDebugNode(host.querySelector('button')!)!.injector.get(Hold)
    directive.confirm.subscribe(props.onConfirm)
    expect(directive.disabled()).toBe(props.disabled)
    return () => app.destroy()
  },
  Web(host, props) {
    const root = Object.assign(web(), props)
    host.append(root)
    return () => root.remove()
  },
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

for (const [name, attach] of Object.entries(mounts)) {
  test(name, async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const onConfirm = vi.fn()
    let cleanup = await attach(host, { disabled: false, onConfirm })
    const button = () => host.querySelector('button')!
    const pointer = (type: string, pointerType = 'mouse') =>
      button().dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerType }))
    const key = (type: string, key: string) =>
      button().dispatchEvent(new KeyboardEvent(type, { key, bubbles: true }))
    const holding = (active: boolean) =>
      vi.waitFor(() => expect(button().hasAttribute('data-holding')).toBe(active))
    try {
      await vi.waitFor(() => expect(button()?.getAttribute('aria-description')).toContain('Space'))
      expect(button().querySelector('[data-progress]')).toBeTruthy()
      key('keydown', 'Enter')
      await holding(true)
      key('keyup', 'Enter')
      await wait(1300)
      expect(onConfirm).not.toHaveBeenCalled()
      for (const kind of ['mouse', 'touch']) {
        pointer('pointerdown', kind)
        await holding(true)
        expect(button().hasAttribute('data-confirmed')).toBe(false)
        expect(button().querySelector('[role=status]')?.textContent).toBe('')
        pointer(kind === 'mouse' ? 'pointerup' : 'pointercancel', kind)
        await holding(false)
        pointer('pointerdown', kind)
        await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1), { timeout: 2000 })
        await vi.waitFor(() => expect(button().hasAttribute('data-confirmed')).toBe(true))
        expect(button().querySelector('[role=status]')?.textContent).toBe('Confirmed')
        pointer('pointerup', kind)
        onConfirm.mockClear()
      }
      for (const k of ['Enter', ' ']) {
        key('keydown', k)
        await holding(true)
        expect(button().hasAttribute('data-confirmed')).toBe(false)
        expect(button().querySelector('[role=status]')?.textContent).toBe('')
        key(k === 'Enter' ? 'keydown' : 'keyup', k === 'Enter' ? 'Escape' : k)
        await holding(false)
        key('keydown', k)
        await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1), { timeout: 2000 })
        key('keyup', k)
        onConfirm.mockClear()
      }
      pointer('pointerdown')
      await holding(true)
      await cleanup()
      cleanup = () => {}
      host.replaceChildren()
      cleanup = await attach(host, { disabled: true, onConfirm })
      await vi.waitFor(() => expect(button()?.disabled).toBe(true))
      key('keydown', 'Enter')
      pointer('pointerdown', 'touch')
      await wait(1350)
      expect(onConfirm).not.toHaveBeenCalled()
    } finally {
      await cleanup()
      host.remove()
    }
  }, 15000)
}

test('the busy behavior follows a hold without changing the base button', () => {
  const instance = createInstance(busyHold, { host: { env: 'browser' } })
  try {
    const root = instance.part('root')
    expect(root.evaluate().attrs['aria-busy']).toBe('false')
    instance.api.start(document.createElement('button'))
    expect(root.evaluate().attrs['aria-busy']).toBe('true')
    instance.api.cancel()
    expect(root.evaluate().attrs['aria-busy']).toBe('false')
    expect(hold.slots.root.names).not.toContain('aria-busy')
  } finally {
    instance.destroy()
  }
})
