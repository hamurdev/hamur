import { parse } from "../shared/serialize.ts"

export function taskMessage(body: unknown): { task: string; payload: unknown } | undefined {
  if (typeof body !== "object" || body === null) return undefined
  const { task, payload } = body as Record<string, unknown>
  if (typeof task !== "string" || typeof payload !== "string") return undefined
  try {
    return { task, payload: parse(payload) }
  } catch {
    return undefined
  }
}

export function invalidTaskMessage(queue: string, id: string): string {
  return `queue ${JSON.stringify(queue)} message ${id} is not a task message { task, payload }`
}
