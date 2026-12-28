type Result = Response | null
type Middleware<T> = (
  event: { context: T; req: { method: string } },
  next: () => Promise<Result>,
) => Promise<Result | undefined>

export function createServer<T>(
  middleware: Middleware<T>[],
): (request: { method: string; url: string; headers: Headers; context: T }) => Promise<Response>
