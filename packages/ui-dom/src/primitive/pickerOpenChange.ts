/** Check the lock and the author's veto before changing the picker's page, focus or draft. */
export function acceptPickerOpenChange<D extends { cancel(): void; readonly isCanceled?: boolean }>(
  open: boolean,
  locked: boolean,
  details: D,
  notify?: (open: boolean, details: D) => void,
) {
  if (open && locked) {
    details.cancel()
    return false
  }
  notify?.(open, details)
  return !details.isCanceled
}
