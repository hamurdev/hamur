import * as React from 'react'
import { createRenderer } from '#test-utils'
import { expect, it } from 'vitest'
import { settle } from '../neutral/timing'
import { changeContract } from './change'

const { render } = createRenderer()

export function controlledContract(id: string, P: any) {
  changeContract(id, P, false)
  if (id !== 'input' && id !== 'textarea-autosize') return

  it(`${id} keeps consecutive edits accepted immediately or in a microtask`, async () => {
    let delayed = false
    function Parent() {
      const [value, setValue] = React.useState('')
      const accept = (next: string) => {
        if (delayed) queueMicrotask(() => setValue(next))
        else setValue(next)
      }
      return (
        <div>
          <P value={value} onValueChange={accept} />
          <output>{value}</output>
        </div>
      )
    }
    const { user } = await render(<Parent />)
    const input = document.querySelector<HTMLInputElement>('input, textarea')!
    await user.click(input)
    let expected = ''
    for (const text of ['quick', 'edits']) {
      const multiline = id === 'textarea-autosize'
      await user.keyboard(text + (multiline ? '{Enter}' : '') + '123')
      await settle()
      expected += text + (multiline ? '\n' : '') + '123'
      expect(input.value).toBe(expected)
      expect(document.querySelector('output')!.textContent).toBe(expected)
      delayed = true
    }
  })
}
