import { afterEach, describe, expect, it, vi } from 'vitest'
import { TextareaAutosizeController } from '../src/textarea-autosize'

describe.skipIf(typeof document === 'undefined')('TextareaAutosizeController in a browser', () => {
  const cleanups: (() => void)[] = []
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup()
    vi.restoreAllMocks()
  })

  function setup() {
    const element = document.createElement('textarea')
    element.style.cssText = 'width:200px;border:0;padding:0;line-height:20px'
    const params = { minRows: 1, maxRows: Infinity, onHeightChange: vi.fn() }
    const controller = new TextareaAutosizeController(() => params)
    document.body.append(element)
    controller.setElement(element)
    cleanups.push(() => {
      controller.dispose()
      element.remove()
    })
    return { element, params, controller }
  }

  const paths = globalThis.CSS?.supports('field-sizing', 'content')
    ? ['native', 'measured']
    : ['measured']
  it.each(paths)('borrows only the bounds it needs in the %s path', (path) => {
    if (path === 'measured') vi.spyOn(CSS, 'supports').mockReturnValue(false)
    const { element, params, controller } = setup()
    const { style } = element
    style.setProperty('min-height', '80px', 'important')
    style.maxHeight = '200px'
    controller.sync()
    expect(style.getPropertyValue('field-sizing')).toBe(path === 'native' ? 'content' : '')
    expect(style.minHeight).toBe('80px')
    element.value = 'first\nsecond'
    element.dispatchEvent(new Event('input'))
    expect(style.maxHeight).toBe('200px')
    params.minRows = 2
    params.maxRows = 4
    controller.sync()
    expect(getComputedStyle(element).minHeight).toBe('40px')
    expect(getComputedStyle(element).maxHeight).toBe('80px')
    params.minRows = 1
    controller.sync()
    expect(style.minHeight).toBe('80px')
    expect(style.getPropertyPriority('min-height')).toBe('important')
    expect(getComputedStyle(element).maxHeight).toBe('80px')
    params.maxRows = Infinity
    controller.sync()
    expect(style.maxHeight).toBe('200px')
  })

  it('restores inline sizing on detach without overwriting later edits', () => {
    const { element, params, controller } = setup()
    const { style } = element
    style.minHeight = '90px'
    style.height = '88px'
    params.minRows = 2
    params.maxRows = 4
    controller.sync()
    expect(getComputedStyle(element).minHeight).toBe('40px')
    style.maxHeight = '150px'
    controller.dispose()
    expect(style.minHeight).toBe('90px')
    expect(style.height).toBe('88px')
    expect(style.maxHeight).toBe('150px')
    expect(style.getPropertyValue('field-sizing')).toBe('')
  })

  it('sizes immediately on updateHeight after a hidden field is revealed', () => {
    const { element, controller } = setup()
    element.style.display = 'none'
    controller.sync()
    element.value = 'one\ntwo\nthree'
    element.style.display = 'block'
    expect(element.offsetHeight).toBe(40)
    controller.actions.updateHeight()
    expect(element.offsetHeight).toBe(60)
  })

  it('keeps fractional line heights across measured rows', () => {
    vi.spyOn(CSS, 'supports').mockReturnValue(false)
    const { element, params, controller } = setup()
    element.style.lineHeight = '19.4px'
    params.maxRows = 10
    element.value = 'line\n'.repeat(9) + 'line'
    controller.sync()
    expect(element.style.maxHeight).toBe('194px')
    expect(element.scrollHeight).toBe(element.clientHeight)
  })

  it('reports the physical border-box height in vertical writing mode', async () => {
    const { element, params, controller } = setup()
    element.style.writingMode = 'vertical-rl'
    element.style.height = '240px'
    controller.sync()
    await vi.waitFor(() => expect(params.onHeightChange).toHaveBeenCalled())
    expect(params.onHeightChange).toHaveBeenLastCalledWith(240)
  })
})
