import { warn } from '@hamur/ui-utils/warn'
import { Timeout } from './popups/timeout'

function hasName(name: unknown) {
  return typeof name === 'string' ? name.trim() !== '' : Boolean(name)
}

/** A blank ID reference or label does not mask another source of an accessible name. */
export function nameSource(...sources: unknown[]) {
  return sources.find(hasName)
}

export function resolveLabelledBy(
  props: { 'aria-labelledby'?: string | undefined; 'aria-label'?: string | undefined },
  fallback: string | undefined,
) {
  const reference = props['aria-labelledby']
  if (hasName(reference)) return reference
  return hasName(props['aria-label']) ? undefined : fallback
}

/** Allow a label rendered later in the same commit to cancel a missing-name warning. */
export class NameCheck<Args extends unknown[] = []> {
  private timeout = new Timeout()

  constructor(private readonly message: string | ((...args: Args) => string)) {}

  static source(props: object, ...labels: unknown[]) {
    if (process.env.NODE_ENV === 'production') return undefined
    const attrs = props as Record<string, unknown>
    return nameSource(...labels, attrs['aria-labelledby'], attrs['aria-label'])
  }

  checkElement(this: NameCheck, host: Element, ...labels: unknown[]) {
    if (process.env.NODE_ENV === 'production') return
    const named = () =>
      nameSource(...labels, host.getAttribute('aria-labelledby'), host.getAttribute('aria-label'))
    if (named()) this.timeout.clear()
    else
      this.timeout.start(0, () => {
        if (!named()) this.report()
      })
  }

  check(accessibleName: unknown, ...args: Args) {
    if (process.env.NODE_ENV === 'production') return
    if (hasName(accessibleName)) {
      this.timeout.clear()
      return
    }
    this.timeout.start(0, () => this.report(...args))
  }

  private report(...args: Args) {
    const message = this.message
    warn(typeof message === 'string' ? message : message(...args))
  }

  dispose() {
    this.timeout.clear()
  }
}
