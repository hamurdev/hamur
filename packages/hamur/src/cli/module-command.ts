import { createContext, type CreateContextOptions, type HamurContext } from "../build/context.ts"
import { diagnostic } from "../shared/diagnostics/index.ts"
import { CliError } from "./types.ts"

export async function runModuleCommand(
  command: string,
  options: CreateContextOptions,
  invoke: (entry: string, hamur: HamurContext) => Promise<number>,
): Promise<number> {
  const hamur = await createContext(options)
  try {
    const name = `@hamur/${command}`
    let entry: string
    try {
      entry = Bun.resolveSync(`${name}/cli`, hamur.options.rootDir)
    } catch {
      throw new CliError("HAMUR_E0102", diagnostic("HAMUR_E0102", { command, package: name }))
    }
    return await invoke(entry, hamur)
  } finally {
    await hamur.hooks.callHook("close")
  }
}
