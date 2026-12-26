import { createRenderer } from '#test-utils'
import { act, waitFor } from '@mui/internal-test-utils'
import { expect, it, onTestFinished, vi } from 'vitest'
import { watchInstances } from '../../../../packages/ui-core/src/primitive/env'
import { composingKey } from '../neutral/composingKey'
import { editor, inputSelector } from './editor'

const { render } = createRenderer()

export function imeContract(id: string, P: unknown) {
  it(`${id} leaves composition keys and the active editor to the IME`, async () => {
    const change = vi.fn()
    const { user } = await render(
      editor(id, P, {
        ...(['number-field', 'search-field'].includes(id)
          ? { defaultValue: id === 'number-field' ? 42 : 'apple' }
          : {}),
      }),
    )
    if (id === 'treegrid') {
      const cell = document.querySelector('[data-testid="cell-head-actions"]')!
      const note = cell.appendChild(document.createElement('input'))
      note.dataset.testid = 'note'
    }
    const input = await waitFor(() => {
      const field =
        document.querySelector<HTMLElement>('[data-testid="note"]') ??
        document.querySelector<HTMLElement>(inputSelector)
      expect(field).toBeTruthy()
      return field as HTMLInputElement
    })
    await act(async () => {
      input.focus()
    })
    if (id === 'cascader') await user.keyboard('japan{End}')
    if (id === 'tree-select') await user.keyboard('app')
    expect(input).toHaveFocus()
    const read = () => [
      input.value ?? input.textContent,
      input.getAttribute('aria-activedescendant'),
      input.getAttribute('aria-expanded'),
    ]
    const before = read()
    onTestFinished(watchInstances({ changed: (_, key) => change(key) }))
    for (const key of ['ArrowDown', 'Enter', 'Escape']) {
      await act(async () => {
        const event = new KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          isComposing: true,
          key,
        })
        expect(input.dispatchEvent(event), key).toBe(true)
        expect(composingKey(input, key), key + ' (229)').toBe(true)
      })
      expect(input).toHaveFocus()
      expect(read()).toEqual(before)
      expect(change).not.toHaveBeenCalled()
    }
    if (id === 'number-field') {
      await user.keyboard('{ArrowDown}')
      expect(input).toHaveValue('41')
    }
  })
}
