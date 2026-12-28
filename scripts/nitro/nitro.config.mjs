export default {
  preset: "standard",
  builder: "bun",
  entry: import.meta.dirname + "/entry.mjs",
  compatibilityDate: "2026-12-23",
  serveStatic: false,
}
