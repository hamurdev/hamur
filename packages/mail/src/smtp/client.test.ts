import { afterEach, expect, test } from "bun:test"
import { outgoing } from "../../test/outgoing.ts"
import { startSmtpServer, type SmtpServer, type SmtpServerOptions } from "../../test/smtp-server.ts"
import { createSmtp, dataOf, UNCONFIRMED, type SmtpOptions, type SmtpTimes } from "./client.ts"
import { bunConnect, type SmtpConnect, type SmtpSocket } from "./sockets.ts"

const servers: SmtpServer[] = []

afterEach(() => {
  for (const server of servers.splice(0)) server.stop()
})

function setup(
  server: SmtpServerOptions = {},
  options: Partial<SmtpOptions> = {},
  times: Partial<SmtpTimes> = {},
): { server: SmtpServer; send: ReturnType<typeof createSmtp>["send"] } {
  const started = startSmtpServer(server)
  servers.push(started)
  const sender = createSmtp(
    { host: "127.0.0.1", port: started.port, secure: false, reuse: true, ...options },
    bunConnect,
    { connect: 5000, command: 5000, idle: 5000, ...times },
  )
  return { server: started, send: sender.send }
}

const failure = (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => "sent",
    (error: Error) => error.message,
  )

const until = async (done: () => boolean) => {
  for (let tries = 0; !done() && tries < 200; tries++) await Bun.sleep(10)
  expect(done()).toBe(true)
}

test("the message goes out dot-stuffed, every line end a CRLF", () => {
  expect(dataOf(".a\r\n..b\n.\rc")).toBe("..a\r\n...b\r\n..\r\nc\r\n.\r\n")
})

test("one transaction: EHLO with the Message-ID's host, MAIL, RCPT, DATA, and the message as it was", async () => {
  const { server, send } = setup({}, { reuse: false })
  const big = `${"x".repeat(70)}\r\n`.repeat(20_000)
  await send(outgoing(`.one\r\n.\r\n..two\r\n${big}`))
  expect(server.messages).toEqual([`Subject: s\r\n\r\n.one\r\n.\r\n..two\r\n${big}\r\n`])
  await until(() => server.sessions[0]!.length === 5)
  expect(server.sessions).toEqual([
    ["EHLO acme.dev", "MAIL FROM:<hello@acme.dev>", "RCPT TO:<ada@x.dev>", "DATA", "QUIT"],
  ])
})

test("a server without STARTTLS gets no AUTH and no mail", async () => {
  const { server, send } = setup(
    { auth: "PLAIN" },
    { secure: "starttls", credentials: () => ({ user: "ada", password: "s3cret" }) },
  )
  expect(await failure(send(outgoing("hi")))).toBe(
    `127.0.0.1:${server.port} did not offer STARTTLS; refusing to send credentials in clear text`,
  )
  expect(server.sessions).toEqual([["EHLO acme.dev"]])
})

test("an address outside ASCII needs SMTPUTF8", async () => {
  const without = setup()
  expect(await failure(without.send(outgoing("hi", "zoë@x.dev")))).toBe(
    'the server does not offer SMTPUTF8, needed for "zoë@x.dev"',
  )
  const { server, send } = setup({ extensions: ["SMTPUTF8"] })
  await send(outgoing("hi", "zoë@x.dev"))
  expect(server.sessions[0]).toContain("MAIL FROM:<hello@acme.dev> SMTPUTF8")
  expect(server.sessions[0]).toContain("RCPT TO:<zoë@x.dev>")
})

test("a refusal fails with the server's text, without the addresses and credentials it repeats", async () => {
  const refused = setup({ answers: { RCPT: "550-5.1.1 <ADA@x.dev>:\r\n550 5.1.1 Recipient address rejected" } })
  expect(await failure(refused.send(outgoing("hi")))).toBe("550 5.1.1 <…>: 5.1.1 Recipient address rejected")
  expect(refused.server.messages).toEqual([])
  const auth = setup({ auth: "PLAIN" }, { credentials: () => ({ user: "ada", password: "wr0ng" }) })
  expect(await failure(auth.send(outgoing("hi")))).toBe("535 5.7.8 Bad credentials AUTH PLAIN …")
  const login = setup({ auth: "LOGIN" }, { credentials: () => ({ user: "ada", password: "wr0ng" }) })
  expect(await failure(login.send(outgoing("hi")))).toBe("535 5.7.8 Bad credentials …")
})

test("a line break in an envelope address or a host name never reaches the server", async () => {
  const { server, send } = setup()
  expect(await failure(send(outgoing("hi", "ada@x.dev>\r\nRCPT TO:<eve@x.dev")))).toBe(
    "the RCPT command holds a line break",
  )
  expect(server.sessions[0]!.some((line) => line.includes("eve"))).toBe(false)
  await send({ ...outgoing("hi"), id: "1@acme.dev\r\nRSET" })
  expect(server.sessions[1]![0]).toBe("EHLO [127.0.0.1]")
})

test("an idle connection is reused, and one that the server ended or that failed is not", async () => {
  const { server, send } = setup()
  await send(outgoing("1"))
  await send(outgoing("2"))
  expect(server.sessions).toHaveLength(1)
  expect(server.sessions[0]!.filter((line) => line === "RSET")).toHaveLength(1)
  server.drop()
  await send(outgoing("3"))
  expect(server.sessions).toHaveLength(2)
  expect(await failure(send(outgoing("4", "a\nb")))).toBe("the RCPT command holds a line break")
  await send(outgoing("5"))
  expect(server.sessions).toHaveLength(3)
  expect(server.messages).toHaveLength(4)
})

test("messages sent at once each have their own connection, and one of them is kept", async () => {
  const { server, send } = setup()
  await Promise.all([send(outgoing("1")), send(outgoing("2")), send(outgoing("3"))])
  expect(server.sessions).toHaveLength(3)
  await until(() => server.sessions.filter((session) => session.includes("QUIT")).length === 2)
  for (const session of server.sessions) expect(session.filter((line) => line === "DATA")).toHaveLength(1)
  await send(outgoing("4"))
  expect(server.sessions).toHaveLength(3)
})

test("an idle connection is closed after its time", async () => {
  const { server, send } = setup({}, {}, { idle: 50 })
  await send(outgoing("1"))
  await until(() => server.sessions[0]!.includes("QUIT"))
  await send(outgoing("2"))
  expect(server.sessions).toHaveLength(2)
})

test("a server that says nothing, or closes, fails the send", async () => {
  const silent = setup({ silent: true }, {}, { command: 50 })
  expect(await failure(silent.send(outgoing("hi")))).toBe("the server did not answer the greeting within 0.05 s")
  const closing = setup({ answers: { MAIL: "close" } })
  expect(await failure(closing.send(outgoing("hi")))).toBe("the server closed the connection")
})

test("a connection that does not open in time fails the send", async () => {
  const sender = createSmtp(
    { host: "smtp.test", port: 587, secure: "starttls", reuse: false },
    () => new Promise(() => {}),
    { connect: 20, command: 20, idle: 20 },
  )
  expect(await failure(sender.send(outgoing("hi")))).toBe("smtp.test:587 did not accept a connection within 0.02 s")
})

test("a timed out connection is torn down, though the server keeps its side open", async () => {
  const silent = setup({ silent: true, halfOpen: true }, {}, { command: 50 })
  expect(await failure(silent.send(outgoing("hi")))).toContain("did not answer the greeting")
  await until(() => silent.server.connections() === 0)
  const stalled = setup(
    { extensions: ["STARTTLS"], stalled: true, halfOpen: true },
    { secure: "starttls" },
    { command: 500 },
  )
  expect(await failure(stalled.send(outgoing("hi")))).toContain("did not answer the TLS handshake")
  await until(() => stalled.server.connections() === 0)
})

test("a connection lost after the end of the message is not a refusal", async () => {
  const { send } = setup({ answers: { ".": "close" } })
  expect(await failure(send(outgoing("hi")))).toBe(UNCONFIRMED)
  const refused = setup({ answers: { DATA: "554 5.7.1 No" } })
  expect(await failure(refused.send(outgoing("hi")))).toBe("554 5.7.1 No")
})

test("a kept connection that received something while idle is not reused", async () => {
  const { server, send } = setup()
  await send(outgoing("1"))
  server.write("250 stale\r\n")
  await Bun.sleep(100)
  await send(outgoing("2"))
  expect(server.sessions).toHaveLength(2)
  expect(server.sessions.flat()).not.toContain("RSET")
})

test("a server that floods an idle connection is cut off", async () => {
  const { server, send } = setup()
  await send(outgoing("1"))
  await until(() => {
    server.write("x".repeat(32_768))
    return server.connections() === 0
  })
  await send(outgoing("2"))
  expect(server.messages).toHaveLength(2)
})

interface Scripted {
  /** The answer to a line, undefined for the usual one; "silent" says nothing and "close" ends the connection. */
  answer?: (line: string) => string | undefined | Promise<string | undefined>
  offers?: string[]
  /** What EHLO offers after STARTTLS. */
  secured?: string[]
  /** Bytes per packet of the server. */
  packet?: number
  /** Answers only once every line of a write is done. */
  holds?: boolean
  /** Takes a write only once this many answers to it were read; Infinity never does. */
  takesAfter?: number
}

/** A sender over a server in memory; `writes` holds every write of each connection. */
function scripted(server: Scripted, times: Partial<SmtpTimes> = {}, options: Partial<SmtpOptions> = {}) {
  const connections: { writes: string[]; closed: boolean }[] = []
  const connect: SmtpConnect = async () => {
    const connection = { writes: [] as string[], closed: false }
    connections.push(connection)
    let offers = server.offers ?? ["PIPELINING"]
    let data = false
    let ended = false
    const packets: Uint8Array[] = []
    let wake = () => {}
    let read = () => {}
    const say = (text: string) => {
      const bytes = new TextEncoder().encode(`${text}\r\n`)
      const size = server.packet ?? bytes.length
      for (let at = 0; at < bytes.length; at += size) packets.push(bytes.slice(at, at + size))
      wake()
    }
    const end = () => {
      ended = true
      wake()
      read()
    }
    const answer = async (line: string) => {
      const own = await server.answer?.(line)
      if (own !== undefined) return own
      if (line.startsWith("EHLO"))
        return ["250-smtp.test", ...offers.map((item) => `250-${item}`), "250 HELP"].join("\r\n")
      if (line === "DATA") data = true
      return line === "DATA" ? "354 Go ahead" : "250 2.0.0 Ok"
    }
    const serve = async (text: string) => {
      if (data) {
        if (!text.endsWith("\r\n.\r\n")) return
        data = false
        return say("250 2.0.0 Queued")
      }
      const held: string[] = []
      for (const line of text.split("\r\n").slice(0, -1)) {
        const reply = await answer(line)
        if (reply === "close") return end()
        if (reply === "silent") continue
        if (server.holds) held.push(reply!)
        else say(reply!)
      }
      if (held.length) say(held.join("\r\n"))
    }
    const socket: SmtpSocket = {
      async read() {
        while (!packets.length && !ended) await new Promise<void>((resolve) => (wake = resolve))
        const packet = packets.shift()
        read()
        return packet
      },
      async write(bytes) {
        const text = new TextDecoder().decode(bytes)
        connection.writes.push(text)
        void serve(text)
        if (server.takesAfter === undefined || !text.startsWith("MAIL")) return
        for (let reads = 0; reads < server.takesAfter; reads++) {
          await new Promise<void>((resolve) => (read = resolve))
          if (ended) throw new Error("the connection is closed")
        }
      },
      async startTls() {
        offers = server.secured ?? offers
        return socket
      },
      close() {
        connection.closed = true
        end()
      },
      end() {},
    }
    say("220 smtp.test ESMTP")
    return socket
  }
  const { send } = createSmtp({ host: "smtp.test", port: 587, secure: false, reuse: true, ...options }, connect, {
    connect: 5000,
    command: 5000,
    idle: 5000,
    ...times,
  })
  return { connections, send }
}

const people = (count: number) => Array.from({ length: count }, (_, at) => `u${at}@x.dev`)

function outgoingTo(to: string[]) {
  const mail = outgoing("hi")
  return { ...mail, envelope: { ...mail.envelope, to } }
}

const recipients = (writes: string[]) =>
  writes.flatMap((text) => [...text.matchAll(/^RCPT TO:<(.*)>\r$/gm)].map((match) => match[1]!))

test("with PIPELINING the sender and the recipients share one write, and DATA waits for their answers", async () => {
  const { connections, send } = scripted({})
  await send(outgoingTo(people(3)))
  await send(outgoingTo(people(1)))
  expect(connections).toHaveLength(1)
  const { writes } = connections[0]!
  expect(writes.filter((text) => !text.startsWith("Subject"))).toEqual([
    "EHLO acme.dev\r\n",
    "MAIL FROM:<hello@acme.dev>\r\nRCPT TO:<u0@x.dev>\r\nRCPT TO:<u1@x.dev>\r\nRCPT TO:<u2@x.dev>\r\n",
    "DATA\r\n",
    "RSET\r\n",
    "MAIL FROM:<hello@acme.dev>\r\nRCPT TO:<u0@x.dev>\r\n",
    "DATA\r\n",
  ])
})

test("without PIPELINING, or with it only before STARTTLS, each command has its own write", async () => {
  const clear = scripted({ offers: ["SMTPUTF8"] })
  await clear.send(outgoingTo(people(3)))
  const tls = scripted({ offers: ["STARTTLS", "PIPELINING"], secured: ["SMTPUTF8"] }, {}, { secure: "starttls" })
  await tls.send(outgoingTo(people(3)))
  for (const { connections } of [clear, tls])
    expect(connections[0]!.writes.filter((text) => /^(MAIL|RCPT)/.test(text))).toEqual([
      "MAIL FROM:<hello@acme.dev>\r\n",
      ...people(3).map((address) => `RCPT TO:<${address}>\r\n`),
    ])
})

test("pipelined answers are read one per command, however they are split", async () => {
  for (const packet of [1, 7, 1000]) {
    const { connections, send } = scripted({
      packet,
      answer: (line) => (line.startsWith("RCPT") ? "250-2.1.5 one\r\n250-2.1.5 twö\r\n250 2.1.5 three" : undefined),
    })
    await send(outgoingTo(people(5)))
    await send(outgoingTo(people(5)))
    expect(connections).toHaveLength(1)
  }
})

test("a refused sender or recipient fails the send with its text, and no message follows", async () => {
  const refusals: [refused: string[], message: string][] = [
    [["MAIL FROM:<hello@acme.dev>", "RCPT TO:<u1@x.dev>"], "550 5.1.1 no MAIL FROM:<…>"],
    [["RCPT TO:<u0@x.dev>"], "550 5.1.1 no RCPT TO:<…>"],
    [["RCPT TO:<u4@x.dev>", "RCPT TO:<u7@x.dev>"], "550 5.1.1 no RCPT TO:<…>"],
    [["RCPT TO:<u8@x.dev>"], "550 5.1.1 no RCPT TO:<…>"],
    [["RCPT TO:<u149@x.dev>"], "550 5.1.1 no RCPT TO:<…>"],
  ]
  for (const [refused, message] of refusals) {
    let refuses = true
    const { connections, send } = scripted({
      answer: (line) => (refuses && refused.includes(line) ? `550 5.1.1 no ${line}` : undefined),
    })
    const count = refused.includes("RCPT TO:<u149@x.dev>") ? 150 : 9
    expect(await failure(send(outgoingTo(people(count))))).toBe(message)
    expect(connections[0]!.closed).toBe(true)
    expect(connections[0]!.writes.some((text) => text.startsWith("DATA"))).toBe(false)
    refuses = false
    await send(outgoingTo(people(count)))
    expect(connections).toHaveLength(2)
  }
})

test("of two refused recipients the first is the error", async () => {
  const codes: Record<string, string> = {
    "RCPT TO:<u2@x.dev>": "452 4.5.3 Later",
    "RCPT TO:<u1@x.dev>": "550 5.1.1 No",
  }
  const { send } = scripted({ answer: (line) => codes[line] })
  expect(await failure(send(outgoingTo(people(4))))).toBe("550 5.1.1 No")
})

test("a server that leaves between two recipients fails the send", async () => {
  for (const [last, message] of [
    ["421 4.3.2 Shutting down", "421 4.3.2 Shutting down"],
    ["close", "the server closed the connection"],
  ] as const) {
    const { connections, send } = scripted({
      answer: (line) => (line.includes("u2@") ? last : line.includes("u3@") ? "close" : undefined),
    })
    expect(await failure(send(outgoingTo(people(6))))).toBe(message)
    expect(connections[0]!.writes.some((text) => text.startsWith("DATA"))).toBe(false)
  }
})

test("thousands of recipients go out in writes of at most 100 commands, each after the answers to the one before", async () => {
  let answered = 0
  const { connections, send } = scripted({
    answer: (line) => {
      if (line.startsWith("RCPT")) answered++
      if (line === "DATA") expect(answered).toBe(2500)
      return undefined
    },
  })
  await send(outgoingTo(people(2500)))
  const batches = connections[0]!.writes.filter((text) => /^(MAIL|RCPT)/.test(text))
  expect(batches.map((text) => text.split("\r\n").length - 1)).toEqual([11, 22, 44, 88, ...Array(23).fill(100), 36])
  expect(recipients(batches)).toEqual(people(2500))
})

test("each pipelined answer has its own time", async () => {
  const slow = scripted(
    { answer: (line) => (line.startsWith("RCPT") ? Bun.sleep(30).then(() => "250 Ok") : undefined) },
    { command: 200 },
  )
  await slow.send(outgoingTo(people(10)))
  const stuck = scripted({ answer: (line) => (line.includes("u3@") ? "silent" : undefined) }, { command: 50 })
  expect(await failure(stuck.send(outgoingTo(people(4))))).toBe("the server did not answer RCPT within 0.05 s")
  expect(stuck.connections[0]!.closed).toBe(true)
})

test("a slow server that holds its answers until a write is done keeps getting short writes", async () => {
  const { connections, send } = scripted(
    { holds: true, answer: (line) => (line.startsWith("RCPT") ? Bun.sleep(10).then(() => "250 Ok") : undefined) },
    { command: 600 },
  )
  await send(outgoingTo(people(80)))
  expect(Math.max(...connections[0]!.writes.map((text) => recipients([text]).length))).toBeLessThanOrEqual(33)
})

test("a server that holds its answers and slows down after the first recipients is not given more than it can answer in time", async () => {
  let taken = 0
  const { connections, send } = scripted(
    {
      holds: true,
      answer: (line) => (line.startsWith("RCPT") ? Bun.sleep(++taken > 10 ? 10 : 1).then(() => "250 Ok") : undefined),
    },
    { command: 600 },
  )
  await send(outgoingTo(people(100)))
  expect(recipients(connections[0]!.writes)).toEqual(people(100))
})

test("answers are read while a write waits, and a write that is never taken times out", async () => {
  const full = scripted({ takesAfter: 5 }, { command: 500 })
  await full.send(outgoingTo(people(8)))
  const never = scripted({ takesAfter: Infinity }, { command: 50 })
  expect(await failure(never.send(outgoingTo(people(8))))).toBe("the server did not answer RCPT within 0.05 s")
  expect(never.connections[0]!.closed).toBe(true)
})

test("a line break in the last of many recipients stops the send before the first command", async () => {
  const { connections, send } = scripted({})
  expect(await failure(send(outgoingTo([...people(300), "a\nb"])))).toBe("the RCPT command holds a line break")
  expect(connections[0]!.writes).toEqual(["EHLO acme.dev\r\n"])
})
