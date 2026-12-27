export const SCRIPT_LOADERS: Record<string, "js" | "jsx" | "ts" | "tsx"> = {
  js: "js",
  mjs: "js",
  cjs: "js",
  jsx: "jsx",
  ts: "ts",
  mts: "ts",
  cts: "ts",
  tsx: "tsx",
}
export const SCRIPT_FILE = /\.([cm]?[jt]sx?)$/

export function scriptLoader(path: string): Bun.JavaScriptLoader | undefined {
  return SCRIPT_LOADERS[SCRIPT_FILE.exec(path)?.[1] ?? ""]
}
