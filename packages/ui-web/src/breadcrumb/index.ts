import {
  BREADCRUMB_ELLIPSIS_TEXT,
  BREADCRUMB_SEPARATOR_TEXT,
  breadcrumbPrimitive,
  breadcrumbTags,
} from '@hamur/ui-dom/breadcrumb'
import { SERVER } from '@hamur/ui-dom/server-base'
import { syncAuthorLabels } from '../internals/labels'
import { defineParts } from '../internals/primitive'
import { defaultText, tagRole } from '../internals/text'

const parts = defineParts(breadcrumbPrimitive, breadcrumbTags, {
  parts: {
    root: {
      // Leave the author's label intact on the server. Replacing a blank there would make
      // the browser treat the fallback as an explicit name when the element upgrades.
      attrs: (attrs) => ({
        ...attrs,
        role: 'navigation',
        ...(SERVER && { 'aria-label': undefined }),
      }),
      liveProps: syncAuthorLabels,
    },
    list: tagRole('list'),
    item: tagRole('listitem'),
    separator: defaultText(BREADCRUMB_SEPARATOR_TEXT),
    ellipsis: defaultText(BREADCRUMB_ELLIPSIS_TEXT),
  },
})

/** The trail of links to the current page: `<hamur-breadcrumb>` and its parts. */
export const Breadcrumb = {
  Root: parts.Root,
  List: parts.List,
  Item: parts.Item,
  Link: parts.Link,
  Page: parts.Page,
  Separator: parts.Separator,
  Ellipsis: parts.Ellipsis,
}
