import { defineEnv } from "hamur"

const port = (raw: string | undefined): number => {
  const value = Number(raw)
  if (!Number.isInteger(value)) throw new Error("must be a number")
  return value
}

export default defineEnv({
  API_KEY: { public: false },
  TASKS_TOKEN: {},
  PORT: { schema: port, default: "3000", description: "Port of the HTTP server" },
  // Name each field directly to share this value with the browser.
  GA_ID: { public: true, description: "Analytics id" },
  SHOW_DEBUG: { public: true, static: true, schema: (raw) => raw === "true", default: "false" },
})
