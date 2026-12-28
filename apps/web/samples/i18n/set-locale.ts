import type { I18nRuntime } from "@hamur/i18n"

// With no_prefix, two quick choices can finish loading in either order.
export async function chooseAgain(i18n: I18nRuntime) {
  const [first, second] = i18n.locales
  if (!first || !second) return
  await Promise.all([i18n.setLocale(first.code), i18n.setLocale(second.code)])
  return i18n.locale.code // second.code
}
