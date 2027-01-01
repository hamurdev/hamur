import { ownerDocument, ownerWindow } from '@hamur/ui-utils/owner'

/**
 * Calls `onRelease` once on the owner document's next matching `pointerup` or `pointercancel` after a
 * `pointerdown` on the element, or when the window loses focus. Returns the cleanup.
 */
export function trackPointerPress(element: Element, onRelease: () => void, pointerId?: number) {
  const doc = ownerDocument(element)
  const win = ownerWindow(element)
  const release = (event: Event) => {
    if ('pointerId' in event && pointerId !== undefined && event.pointerId !== pointerId) return
    cleanup()
    onRelease()
  }
  const cleanup = () => {
    win.removeEventListener('blur', release)
    doc.removeEventListener('pointerup', release, true)
    doc.removeEventListener('pointercancel', release, true)
  }
  win.addEventListener('blur', release)
  doc.addEventListener('pointerup', release, true)
  doc.addEventListener('pointercancel', release, true)
  return cleanup
}
