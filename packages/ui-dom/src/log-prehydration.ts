import { scrollInsetScript } from './indicator-prehydration'

interface ScriptInput {
  /** What names the element. */
  value: string | undefined
  /** The expression of the element `i` names. */
  find: string
  /** Whether a viewport without a target scrolls only while following. */
  followOnly?: boolean
}

function getScript({ value, find, followOnly }: ScriptInput) {
  const viewport = 'var s=document.currentScript,e=s&&s.previousElementSibling;if(!e)return;'
  const guard = followOnly ? 'if(!e.hasAttribute("data-following"))return;' : ''
  if (!value) {
    return `!function(){${viewport}${guard}e.scrollTo({top:e.scrollHeight,behavior:"instant"})}();`
  }
  const id = JSON.stringify(value).replace(/</g, '\\u003c')
  return `!function(i){${scrollInsetScript}${viewport}var t=${find},p=e.scrollHeight;if(t&&e.contains(t))p=e.scrollTop+t.getBoundingClientRect().top-e.getBoundingClientRect().top-e.clientTop-z(getComputedStyle(e).scrollPaddingTop,e.clientHeight)-(parseFloat(getComputedStyle(t).scrollMarginTop)||0);${guard ? 'else ' + guard : ''}e.scrollTo({top:p,behavior:"instant"})}(${id});`
}

/**
 * The inline script of `Log.Viewport`'s `renderBeforeHydration`: rendered right after the Viewport
 * in server HTML, it scrolls the Viewport to its end at once, before the page is hydrated, when the
 * log follows its end (`data-following`). With `targetId` it scrolls to the element with that id
 * instead, following or not, when the Viewport holds it.
 */
export function getLogPrehydrationScript(options: { targetId?: string | undefined } = {}) {
  return getScript({
    value: options.targetId,
    find: 'document.getElementById(i)',
    followOnly: true,
  })
}

/**
 * The same script for a component made of Log that opens at the first element `selector` names in
 * the Viewport, or without one at its end, following or not.
 */
export function getLogSelectorPrehydrationScript(selector: string | undefined) {
  return getScript({
    value: selector,
    find: 'e.querySelector(i)',
  })
}
