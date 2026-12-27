import { closest } from './shadowDom';

export function elementDirection(target: EventTarget | null | undefined, fallback: 'ltr' | 'rtl') {
  const parent = closest(target as Node | null, '[dir="ltr" i], [dir="rtl" i]');
  // The renderer collapses an absent provider to LTR, so only RTL identifies an override.
  if (fallback === 'rtl' && (parent?.localName === 'html' || parent?.localName === 'body')) {
    return fallback;
  }
  const dir = parent?.getAttribute('dir')?.toLowerCase();
  return dir === 'rtl' || dir === 'ltr' ? dir : fallback;
}
