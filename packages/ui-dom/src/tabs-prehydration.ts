import { buildIndicatorPrehydrationScript } from './indicator-prehydration'

export const tabsIndicatorPrehydrationScript: string =
  /* @__PURE__ */ buildIndicatorPrehydrationScript({
    container: '[role="tablist"]',
    find: 'e.querySelector("[data-active]")',
    marker: 'data-active',
    prefix: '--active-tab-',
  })
