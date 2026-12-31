import { isModifiedClick } from '@hamur/ui-core/events'
import { ownerDocument } from '@hamur/ui-utils/owner'

/** Whether the browser opens the link elsewhere, so this page stays as it is. */
export const opensElsewhere = (link: Element, event: MouseEvent) =>
  isModifiedClick(event) ||
  link.hasAttribute('download') ||
  !/^(_self)?$/i.test(
    link.getAttribute('target') ??
      ownerDocument(link).querySelector<HTMLBaseElement>('base[target]')?.target ??
      '',
  )
