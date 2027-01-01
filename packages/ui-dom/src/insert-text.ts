import { ownerDocument, ownerWindow } from '@hamur/ui-utils/owner'
import type { TextControlElement } from './popups/textControlAnchor'

// The caller keeps to `maxlength`, which not every browser applies here.
export function insertText(
  element: TextControlElement,
  text: string,
  start: number,
  end: number,
  inputType: 'insertText' | 'insertReplacementText' = 'insertText',
) {
  const blocked = () => element.matches(':disabled,[readonly]')
  const focused = () => (element.getRootNode() as Document | ShadowRoot).activeElement === element
  if ((text === '' && start === end) || blocked()) return
  if (!focused()) element.focus()
  // A focus handler may redirect focus or make this control read only.
  if (!focused() || blocked()) return
  element.setSelectionRange(start, end)
  const { selectionStart, selectionEnd } = element
  // After clamping the offsets, a native delete at a caret would be a Backspace.
  if (text === '' && selectionStart === selectionEnd) return
  try {
    if (ownerDocument(element).execCommand?.(text ? 'insertText' : 'delete', false, text)) return
  } catch {
    // Use the range fallback where the command is unavailable.
  }
  if (!focused() || blocked()) return
  element.setRangeText(text, selectionStart!, selectionEnd!, 'end')
  const EventConstructor = ownerWindow(element).InputEvent ?? InputEvent
  element.dispatchEvent(
    new EventConstructor('input', { bubbles: true, composed: true, inputType, data: text }),
  )
}
