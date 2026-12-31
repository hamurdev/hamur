// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { loadKernel } from '../../../ui-core/test/primitive/kernel'

it('reports and measures only actual accordion changes', async () => {
  const { testHost } = await loadKernel()
  const { createInstance } = await import('@hamur/ui-core/primitive/index')
  const { createChangeEventDetails, REASONS } = await import('@hamur/ui-core')
  const { accordionPrimitive } = await import('../../src/accordion')
  const onValueChange = vi.fn()
  const beforeWrite = vi.fn()
  const root = createInstance(accordionPrimitive, {
    host: testHost.host(),
    options: { defaultValue: ['a'], onValueChange },
  })
  const api = root.api as import('../../src/accordion').AccordionApi
  const request = (item: string, open: boolean) =>
    api.setItemOpen(item, open, createChangeEventDetails(REASONS.triggerPress), beforeWrite)
  expect(request('a', true)).toBe(false)
  expect(request('b', false)).toBe(false)
  expect(onValueChange).not.toHaveBeenCalled()
  expect(beforeWrite).not.toHaveBeenCalled()
  expect(request('b', true)).toBe(true)
  expect(onValueChange).toHaveBeenCalledWith(['b'], expect.anything())
  expect(beforeWrite).toHaveBeenCalledOnce()
  expect(request('b', true)).toBe(false)
  expect(onValueChange).toHaveBeenCalledOnce()
  expect(beforeWrite).toHaveBeenCalledOnce()
})

it('projects only the first value into single-mode slots without changing the input', async () => {
  const { testHost } = await loadKernel()
  const { createInstance } = await import('@hamur/ui-core/primitive/index')
  const { accordionPrimitive, accordionItemPrimitive } = await import('../../src/accordion')
  const host = testHost.host()
  const value = ['a', 'b']
  const root = createInstance(accordionPrimitive, { host, options: { value } })
  const item = createInstance(accordionItemPrimitive, { host, options: { root, value: 'b' } })
  const trigger = item.part('trigger')
  const panel = item.part('panel')
  expect(root.part('root').evaluate({}).state).toMatchObject({ value: ['a'] })
  expect(item.part('root').evaluate({}).state).toMatchObject({
    value: ['a'],
    open: false,
    hidden: true,
  })
  expect(trigger.evaluate({}).attrs['aria-expanded']).toBe('false')
  expect(panel.evaluate({}).present).toBe(false)
  root.update({ value, multiple: true })
  expect(trigger.evaluate({}).attrs['aria-expanded']).toBe('true')
  expect(value).toEqual(['a', 'b'])
})
