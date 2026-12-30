# Breadcrumb

The path from the top of the site to the current page.

## Usage

`BreadcrumbList` holds `BreadcrumbItem`s with a `BreadcrumbLink` or, for the current page, `BreadcrumbPage`; put a `BreadcrumbSeparator` between items and `BreadcrumbEllipsis` where levels are left out.

Inside `BreadcrumbList`, give `BreadcrumbCollection` the route `items` and `maxItems`. Render each entry in a `BreadcrumbItem`. For `type === "ellipsis"`, wrap `BreadcrumbEllipsis` in a button that opens a menu of the hidden links in `entry.items`. Set the button’s `aria-label` to `entry.label` because the icon is hidden from assistive technology. For other entries, render a route link or the current page.

## Examples

| Example | Shows                              |
| ------- | ---------------------------------- |
| Default | Three levels and the current page. |

## Notes

The item is the headless [Breadcrumb](/docs/breadcrumb) under shadcn's names, so it differs from shadcn's in these places:

- `BreadcrumbPage` is a `span` with `aria-current="page"` and no `role="link"` or `aria-disabled`: a link role on text that is not focusable is skipped by TalkBack and rejected by accessibility linters.
- `BreadcrumbLink` takes `active`, which sets `aria-current="page"` and keeps the link's `href` and focus; `render` still replaces the `<a>`.
- The nav defaults to "breadcrumb" ("Breadcrumb" in Angular). Set `labels.root` to translate it. An explicit `aria-label` or `aria-labelledby` takes precedence.
- `BreadcrumbCollection` exposes the headless collection. Set `labels.ellipsis` on `Breadcrumb` to translate its button label. The placeholder `{count}` expands to the number of hidden levels.
