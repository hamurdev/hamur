import { buildIndicatorPrehydrationScript } from './indicator-prehydration'

export const segmentGroupIndicatorPrehydrationScript: string =
  /* @__PURE__ */ buildIndicatorPrehydrationScript({
    container: '[role="radiogroup"]',
    find: `Array.prototype.find.call(e.querySelectorAll('[role="radio"][data-checked]'),function(o){return o.closest('[role="radiogroup"]')===e})`,
    marker: 'data-checked',
    prefix: '--active-segment-',
  })
