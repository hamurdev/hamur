import { runModuleCommand } from "../module-command.ts"
import { CliError, defineCommand } from "../types.ts"
import { diagnostic } from "../../shared/diagnostics/index.ts"

const SUBCOMMANDS = ["migrate", "status", "new"]

type RunDbCommand = (
  args: { command: string; name?: string; connection?: string; out(line: string): void },
  hamur: unknown,
) => Promise<number>

/** The module's command; the core resolves the context and hands it to `runDbCommand` of `@hamur/db/cli`. */
export const db = defineCommand({
  usage: "hamur db <migrate|status|new <name>> [root] [--connection <name>] [--prod] [--mode <name>] [--debug]",
  positional: "root",
  positionals: 3,
  subcommands: SUBCOMMANDS,
  rootOf: ([command, ...rest]) => rest[command === "new" ? 1 : 0],
  loadsConfig: true,
  options: { connection: { type: "string" }, prod: { type: "boolean" }, mode: { type: "string" } },
  async run({ positionals, values, debug, config, out }) {
    const [command = "", ...rest] = positionals
    if (!SUBCOMMANDS.includes(command))
      throw new CliError(
        "HAMUR_E0073",
        diagnostic("HAMUR_E0073", {
          group: "db",
          sub: command ? ` ${command}` : "",
          commands: "migrate, status or new",
        }),
      )
    const name = command === "new" ? rest.shift() : undefined
    if (rest.length > 1) throw new CliError("HAMUR_E0068", diagnostic("HAMUR_E0068", { argument: rest[1]! }))
    const prod = values.prod === true
    return runModuleCommand(
      "db",
      {
        rootDir: rest[0] ?? ".",
        dev: !prod,
        mode: values.mode ?? (prod ? "production" : undefined),
        debug,
        ...config,
      },
      async (entry, hamur) => {
        const { runDbCommand } = (await import(entry)) as { runDbCommand: RunDbCommand }
        return runDbCommand(
          {
            command,
            ...(name === undefined ? {} : { name }),
            ...(typeof values.connection === "string" ? { connection: values.connection } : {}),
            out: out.line,
          },
          hamur,
        )
      },
    )
  },
})
