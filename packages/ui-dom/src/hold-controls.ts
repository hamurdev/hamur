import { ownerWindow } from '@hamur/ui-utils/owner'

const CONTROLS =
  'input:not([type="button"],[type="submit"],[type="reset"],[type="image"]),select,textarea'

const isControl = (element: Element) =>
  element.matches(CONTROLS) ||
  Boolean((element.constructor as { formAssociated?: boolean }).formAssociated)

// Only one observer may interpret writes to a control. Otherwise another hold's own
// disabled write looks like an application change.
const holds = new WeakMap<Element, ReturnType<typeof createHold>>()

function createHold(control: Element) {
  const sync = () => {
    hold.restore = !control.hasAttribute('disabled')
    if (hold.restore) {
      control.setAttribute('disabled', '')
      observer.takeRecords()
    }
  }
  const observer = new (ownerWindow(control) as Window & typeof globalThis).MutationObserver(sync)
  const hold = { count: 0, restore: false, observer, sync }
  holds.set(control, hold)
  observer.observe(control, { attributeFilter: ['disabled'] })
  return hold
}

/**
 * Disables the form controls inside `element`, also those added later, so a form neither
 * submits nor validates them. Buttons stay as they are: a disabled default button would stop Enter
 * from submitting the form. A control the app disables or enables meanwhile keeps the app's choice.
 * Returns the release, which enables again what it disabled unless `restore` is `false`.
 */
export function holdControls(element: Element): (restore?: boolean) => void {
  const held = new Set<Element>()
  const holdAll = (root: Element) => {
    for (const control of [root, ...Array.from(root.querySelectorAll('*'))]) {
      if (!isControl(control) || held.has(control)) continue
      held.add(control)
      const hold = holds.get(control) ?? createHold(control)
      hold.count++
      if (hold.count === 1 || hold.observer.takeRecords().length) hold.sync()
    }
  }
  const release = (control: Element, restore: boolean) => {
    held.delete(control)
    const hold = holds.get(control)!
    const written = hold.observer.takeRecords().length
    if (--hold.count) {
      if (written) hold.sync()
      if (!restore) hold.restore = false
    } else {
      holds.delete(control)
      hold.observer.disconnect()
      if (restore && hold.restore && !written) control.removeAttribute('disabled')
    }
  }
  const read = (records: MutationRecord[]) => {
    for (const control of held) if (!element.contains(control)) release(control, true)
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType === 1 && element.contains(node)) holdAll(node as Element)
      }
    }
  }
  const observer = new (ownerWindow(element) as Window & typeof globalThis).MutationObserver(read)
  holdAll(element)
  observer.observe(element, { subtree: true, childList: true })
  return (restore = true) => {
    observer.disconnect()
    for (const control of held) release(control, restore)
  }
}
