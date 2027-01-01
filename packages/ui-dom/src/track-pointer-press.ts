import { ownerDocument } from '@hamur/ui-utils/owner'

/**
 * Calls `onRelease` once on the owner document's next matching `pointerup` or `pointercancel` after a
 * `pointerdown` on the element. Returns the cleanup.
 */
export function trackPointerPress(element: Element, onRelease: () => void, pointerId?: number) {
  const doc = ownerDocument(element)
  const release = (event: PointerEvent) => {
    if (pointerId !== undefined && event.pointerId !== undefined && event.pointerId !== pointerId)
      return
    cleanup()
    onRelease()
  }
  const cleanup = () => {
    doc.removeEventListener('pointerup', release, true)
    doc.removeEventListener('pointercancel', release, true)
  }
  doc.addEventListener('pointerup', release, true)
  doc.addEventListener('pointercancel', release, true)
  return cleanup
}
