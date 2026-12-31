import { afterEach, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import '../src/direction-provider'
import '../src/toolbar'

afterEach(() => {
  document.body.innerHTML = ''
})

it('follows changes to the direction provider while mounted', async () => {
  document.body.innerHTML = `<hamur-direction-provider direction="ltr"><hamur-toolbar>
    <hamur-toolbar-button><button>One</button></hamur-toolbar-button>
    <hamur-toolbar-button><button>Two</button></hamur-toolbar-button>
    <hamur-toolbar-button><button>Three</button></hamur-toolbar-button>
  </hamur-toolbar></hamur-direction-provider>`
  await new Promise((resolve) => setTimeout(resolve))
  const buttons = document.querySelectorAll('button')
  buttons[1].focus()
  document.querySelector('hamur-direction-provider')!.setAttribute('direction', 'rtl')
  await userEvent.keyboard('{ArrowLeft}')
  expect(document.activeElement).toBe(buttons[2])
})

it('allows selecting read-only text and tabbing out without editing it', async () => {
  document.body.innerHTML = `<hamur-toolbar>
    <hamur-toolbar-input disabled><input value="abcd"></hamur-toolbar-input>
  </hamur-toolbar><button>After</button>`
  await new Promise((resolve) => setTimeout(resolve))
  const input = document.querySelector('input')!
  input.focus()
  input.setSelectionRange(1, 1)
  expect(input.selectionStart).toBe(1)
  await userEvent.keyboard('{Control>}a{/Control}')
  expect([input.selectionStart, input.selectionEnd]).toEqual([0, 4])
  await userEvent.keyboard('x')
  expect(input.value).toBe('abcd')
  await userEvent.keyboard('{Tab}')
  expect(document.activeElement).toBe(document.querySelector('button'))
})

it('respects author changes to readonly when a disabled input is released', async () => {
  document.body.innerHTML = `<hamur-toolbar>
    <hamur-toolbar-input disabled><input></hamur-toolbar-input>
  </hamur-toolbar>`
  await new Promise((resolve) => setTimeout(resolve))
  const host = document.querySelector('hamur-toolbar-input')!
  const input = document.querySelector('input')!
  expect(input.readOnly).toBe(true)
  input.readOnly = true
  host.removeAttribute('disabled')
  await new Promise((resolve) => setTimeout(resolve))
  expect(input.readOnly).toBe(true)
  host.setAttribute('disabled', '')
  await new Promise((resolve) => setTimeout(resolve))
  input.readOnly = false
  await new Promise((resolve) => setTimeout(resolve))
  expect(input.readOnly).toBe(true)
  host.remove()
  await new Promise((resolve) => setTimeout(resolve))
  expect(input.readOnly).toBe(false)
})

it('blocks range changes even on modified arrow keys', async () => {
  document.body.innerHTML = `<hamur-toolbar>
    <hamur-toolbar-input disabled><input type="range" value="50"></hamur-toolbar-input>
  </hamur-toolbar>`
  await new Promise((resolve) => setTimeout(resolve))
  const host = document.querySelector('hamur-toolbar-input')!
  const input = document.querySelector('input')!
  input.focus()
  await userEvent.keyboard('{ArrowUp}{Control>}{ArrowUp}{/Control}')
  expect(input.value).toBe('50')
  host.removeAttribute('disabled')
  await new Promise((resolve) => setTimeout(resolve))
  await userEvent.keyboard('{ArrowUp}')
  expect(input.value).toBe('51')
})
