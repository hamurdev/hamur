import { definePlugin, useHydration } from "hamur/app"

export default definePlugin((app) => {
  const prefs = { locale: "en", startedAt: 0 }
  // The setter receives the same revived value as other references in the page.
  // The error page can use these preferences on its first client render too.
  useHydration(
    app,
    "prefs",
    () => prefs,
    (value) => Object.assign(prefs, value),
  )
  return { provide: { prefs } }
})
