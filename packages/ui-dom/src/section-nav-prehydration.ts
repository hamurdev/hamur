import { SECTION_NAV_DEFAULTS } from '@hamur/ui-core'
import { getIndicatorPrehydrationScript, scrollInsetScript } from './indicator-prehydration'

const SCROLL =
  scrollInsetScript +
  'function k(a,b){const c=getComputedStyle(e),d=getComputedStyle(n),p=(t,a)=>z(t[a],e.clientWidth);if(!/auto|scroll/.test(c.overflowX)||e.scrollWidth<=e.clientWidth)return;const g=a-p(d,"scrollMarginLeft")-p(c,"scrollPaddingLeft"),r=a+b+p(d,"scrollMarginRight")-e.clientWidth+p(c,"scrollPaddingRight"),x=e.scrollLeft;e.scrollTo({left:"rtl"===c.direction?g<x?g:Math.max(r,x):r>x?r:Math.min(g,x),behavior:"instant"})}'

/**
 * The inline script of `SectionNav.Indicator`'s `renderBeforeHydration`, rendered right after it in
 * server HTML: it places the Indicator over the active Link and, unless the Root turned it off,
 * scrolls the row to that Link, before the first paint.
 */
export function getSectionNavPrehydrationScript(
  options: { scrollActiveIntoView?: boolean | undefined } = {},
) {
  const scroll = options.scrollActiveIntoView ?? SECTION_NAV_DEFAULTS.scrollActiveIntoView
  return getIndicatorPrehydrationScript({
    container: 'ul,ol,[role="list"]',
    find: 'Array.prototype.find.call(e.querySelectorAll("[aria-current][data-active]"),function(o){return!o.closest("[hidden]")})',
    marker: 'data-active',
    prefix: '--active-link-',
    follow: true,
    scroll: scroll ? SCROLL : '',
  })
}
