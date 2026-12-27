import { expect, test } from "bun:test"
import { createEvent } from "../server/event.ts"
import type { WebSocketPeer } from "../server/websocket.ts"
import serve, { socketObject, type WorkersHandler, type WorkersSocket } from "./cloudflare.ts"

function fakeSocket(attachment?: unknown) {
  const closes: [number, string][] = []
  return {
    closes,
    readyState: 1,
    accept() {},
    send() {},
    close(code: number, reason: string) {
      closes.push([code, reason])
    },
    deserializeAttachment: () => attachment,
    serializeAttachment() {},
  }
}

test("worker and object sockets enforce the same byte limit on text and binary messages", async () => {
  const Base = class {
    constructor(_state: unknown, _env: unknown) {}
  }
  const state = { acceptWebSocket() {}, getWebSockets: () => [], waitUntil() {} }
  const allowed = ["abcd", "éé", "😀", new ArrayBuffer(4)]
  const refused = ["abcde", "ééa", "😀a", new ArrayBuffer(5)]
  const delivered = ["abcd", "éé", "😀", new Uint8Array(4)]
  const received: unknown[] = []
  const done = Promise.withResolvers<void>()
  const route = () => ({
    event: createEvent(new Request("http://x/_ws/lobby")),
    route: "/_ws/:room",
    hooks: {
      message(_peer: WebSocketPeer, data: unknown) {
        received.push(data)
        if (received.length === allowed.length * 2) done.resolve()
      },
    },
  })
  const object = new (socketObject(Base, { socketRoute: async () => route() } as unknown as WorkersHandler, {
    maxBodySize: 4,
  }))(state, {})
  const socket = fakeSocket({ id: "p1", route: "/_ws/:room", params: {}, url: "http://x/_ws/lobby" })
  for (const data of [...allowed, ...refused]) await object.webSocketMessage(socket as unknown as WorkersSocket, data)
  expect(received).toEqual(delivered)
  expect(socket.closes).toEqual(refused.map(() => [1009, "Message Too Big"]))

  const globals = globalThis as { WebSocketPair?: unknown }
  const previous = globals.WebSocketPair
  let send!: (event: { data: string | ArrayBuffer }) => void
  const server = {
    ...fakeSocket(),
    addEventListener(name: string, listener: typeof send) {
      if (name === "message") send = listener
    },
  }
  globals.WebSocketPair = class {
    0 = fakeSocket()
    1 = server
  }
  try {
    const host = serve(
      {
        async fetch(_request: Request, platform: { upgrade(data: unknown, headers: Headers): boolean }) {
          platform.upgrade(route(), new Headers())
          return new Response()
        },
      } as unknown as WorkersHandler,
      { websocket: "worker", maxBodySize: 4 },
    )
    await host.fetch(new Request("http://x/_ws/lobby")).catch(() => {})
    for (const data of [...allowed, ...refused]) send({ data })
    await done.promise
    expect(received).toEqual([...delivered, ...delivered])
    expect(server.closes).toEqual(socket.closes)
  } finally {
    globals.WebSocketPair = previous
  }
})
