// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { holdControls } from '../src/hold-controls'

const setup = () => {
  document.body.innerHTML =
    '<form><div><input id="text"><input id="off" disabled><select id="select"></select><button id="button"></button></div></form>'
  const get = (id: string) => document.getElementById(id) as HTMLInputElement
  return { element: document.querySelector('div')!, get }
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => {
  document.body.innerHTML = ''
})

describe('holdControls', () => {
  it('disables the controls but no button, and enables only those again', () => {
    const { element, get } = setup()
    const release = holdControls(element)
    expect(get('text').disabled).toBe(true)
    expect(get('select').disabled).toBe(true)
    expect(get('button').disabled).toBe(false)
    release()
    expect(get('text').disabled).toBe(false)
    expect(get('select').disabled).toBe(false)
    expect(get('off').disabled).toBe(true)
  })

  it('disables a control that is added later', async () => {
    const { element, get } = setup()
    const release = holdControls(element)
    element.insertAdjacentHTML('beforeend', '<p><textarea id="late"></textarea></p>')
    expect(get('late').disabled).toBe(false)
    await tick()
    expect(get('late').disabled).toBe(true)
    release()
    expect(get('late').disabled).toBe(false)
  })

  it('keeps the choice of the app that writes `disabled` meanwhile', async () => {
    const { element, get } = setup()
    const release = holdControls(element)
    get('text').disabled = true
    get('off').disabled = false
    await tick()
    expect(get('off').disabled).toBe(true)
    release()
    expect(get('text').disabled).toBe(true)
    expect(get('off').disabled).toBe(false)
  })

  it.each(['append', 'remove', 'replace'])(
    'restores a select immediately after an option %s',
    (action) => {
      const { element } = setup()
      const select = element.querySelector('select')!
      const option = document.createElement('option')
      select.append(option)
      const release = holdControls(element)
      expect(select.disabled).toBe(true)
      if (action === 'append') select.append(document.createElement('option'))
      if (action === 'remove') option.remove()
      if (action === 'replace') option.replaceWith(document.createElement('option'))
      release()
      expect(select.disabled).toBe(false)
    },
  )

  it('preserves pending disabled writes alongside option changes on immediate release', () => {
    const { element } = setup()
    const select = element.querySelector('select')!
    const release = holdControls(element)
    select.append(document.createElement('option'))
    select.disabled = true
    release()
    expect(select.disabled).toBe(true)
  })

  it.each(['inner', 'outer'])('keeps controls held after %s release', async (first) => {
    const { element, get } = setup()
    const input = get('text')
    const inner = holdControls(element)
    const outer = holdControls(element.parentElement!)
    const [release, finish] = first === 'inner' ? [inner, outer] : [outer, inner]
    release()
    release()
    expect(input.disabled).toBe(true)
    await tick()
    expect(input.disabled).toBe(true)
    finish()
    expect(input.disabled).toBe(false)
    expect(get('off').disabled).toBe(true)
  })

  it('preserves author changes on controls shared by two holds', async () => {
    const { element, get } = setup()
    const inner = holdControls(element)
    const outer = holdControls(element.parentElement!)
    get('off').disabled = false
    await tick()
    expect(get('off').disabled).toBe(true)
    get('text').disabled = true
    inner()
    expect(get('off').disabled).toBe(true)
    outer()
    expect(get('off').disabled).toBe(false)
    expect(get('text').disabled).toBe(true)
  })

  it('reapplies a pending enable when another hold begins or ends', () => {
    const { element, get } = setup()
    const input = get('text')
    const inner = holdControls(element)
    input.disabled = false
    const outer = holdControls(element.parentElement!)
    expect(input.disabled).toBe(true)
    input.disabled = false
    inner()
    expect(input.disabled).toBe(true)
    outer()
    expect(input.disabled).toBe(false)
  })

  it('releases only the holds a moved subtree has left', async () => {
    const { element, get } = setup()
    const input = get('text')
    const wrapper = element.appendChild(document.createElement('span'))
    wrapper.append(input)
    const inner = holdControls(element)
    const outer = holdControls(element.parentElement!)
    element.parentElement!.append(wrapper)
    await tick()
    expect(input.disabled).toBe(true)
    document.body.append(wrapper)
    await tick()
    expect(input.disabled).toBe(false)
    input.disabled = true
    outer()
    inner()
    expect(input.disabled).toBe(true)
  })

  it('keeps a discarded control disabled after its other hold ends', () => {
    const { element, get } = setup()
    const inner = holdControls(element)
    const outer = holdControls(element.parentElement!)
    outer(false)
    inner()
    expect(get('text').disabled).toBe(true)
  })

  it('enables nothing with `restore` false', () => {
    const { element, get } = setup()
    holdControls(element)(false)
    expect(get('text').disabled).toBe(true)
  })
})
