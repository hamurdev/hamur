import { closest } from './shadowDom';

export function elementDirection(target: EventTarget | null | undefined, fallback: 'ltr' | 'rtl') {
  const parent = closest(target as Node | null, '[dir="ltr" i], [dir="rtl" i]');
  const dir = parent?.getAttribute('dir')?.toLowerCase();
  return dir === 'rtl' || dir === 'ltr' ? dir : fallback;
}
