import { afterEach, beforeEach, describe, expect, jest, setSystemTime, test } from "bun:test"
import { join } from "node:path"
import { createLogger, type LogRecord } from "../../log/index.ts"
import { createOtlpExporter, encodeTraces, parsePairs, type OtlpEnv, type OtlpOptions } from "./otlp.ts"
import { createOtlpLogSink } from "./otlp-logs.ts"
import { createOtlpMetricExporter } from "./otlp-metrics.ts"
import { createBatchProcessor } from "./processor.ts"
import { createResource, type ReadonlySpan, type SpanAttributes } from "./trace.ts"
import { diagnostic } from "../../shared/diagnostics/index.ts"

const FIXTURE = join(import.meta.dir, "../../../../../tests/fixtures/otlp/three-spans.json")
const TRACE = "4bf92f3577b34da6a3ce929d0e0e4736"
const RESOURCE: SpanAttributes = {
  "service.name": "shop",
  "service.version": "1.2.3",
  "telemetry.sdk.name": "hamur",
  "telemetry.sdk.language": "webjs",
  "telemetry.sdk.version": "0.0.1",
}

const T0 = 1761382800123.456

const THREE: ReadonlySpan[] = [
  {
    traceId: TRACE,
    spanId: "00f067aa0ba902b7",
    name: "GET /posts/:id",
    kind: "server",
    startTime: T0,
    endTime: T0 + 12.5,
    attributes: {
      "http.request.method": "GET",
      "http.response.status_code": 200,
      "hamur.sampling.ratio": 0.25,
      "hamur.request.cached": false,
      "hamur.route.params": ["id", "slug"],
    },
    events: [],
    status: { code: "unset" },
  },
  {
    traceId: TRACE,
    spanId: "b7ad6b7169203331",
    parentSpanId: "00f067aa0ba902b7",
    name: "read post",
    kind: "internal",
    startTime: T0 + 1,
    endTime: T0 + 6.25,
    attributes: { "hamur.route.name": "post", "hamur.retries": [1, 2.5] },
    events: [
      {
        name: "exception",
        time: T0 + 5,
        attributes: {
          "exception.type": "Error",
          "exception.message": "boom",
          "exception.stacktrace": "Error: boom\n    at load (post.ts:3:9)",
        },
      },
    ],
    status: { code: "error", message: "boom" },
  },
  {
    traceId: TRACE,
    spanId: "53995c3f42cd8ad8",
    parentSpanId: "00f067aa0ba902b7",
    name: "GET",
    kind: "client",
    startTime: T0 + 7,
    endTime: T0 + 11,
    attributes: {
      "http.request.method": "GET",
      "url.full": "https://api.example.com/posts",
      "server.port": 443,
      "hamur.fetch.local": false,
      "hamur.flags": [true, false],
    },
    events: [],
    status: { code: "ok" },
  },
]

interface Stub {
  url: string
  requests: Array<{ url: string; headers: Headers; body: string }>
  answers: Array<(request: Request) => Response | Promise<Response>>
  stop(): void
}

function stub(): Stub {
  const requests: Stub["requests"] = []
  const answers: Stub["answers"] = []
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      requests.push({ url: new URL(request.url).pathname, headers: request.headers, body: await request.text() })
      const answer = answers.shift()
      return answer
        ? answer(request)
        : new Response("{}", { status: 200, headers: { "content-type": "application/json" } })
    },
  })
  return { url: `http://localhost:${server.port}`, requests, answers, stop: () => void server.stop(true) }
}

const stubs: Stub[] = []
function collector(): Stub {
  const made = stub()
  stubs.push(made)
  return made
}
afterEach(() => {
  for (const made of stubs.splice(0)) made.stop()
})

function logger() {
  const records: LogRecord[] = []
  const log = createLogger({ level: "debug", sink: { write: (record) => void records.push(record) } })
  return {
    log,
    records,
    messages: (level: string) => records.filter((record) => record.level === level).map((record) => record.msg),
  }
}

function exporter(config: false | OtlpOptions | undefined, env: OtlpEnv = {}) {
  const { log, records, messages } = logger()
  return { exporter: createOtlpExporter(config, env, log), records, messages }
}

const spans = (count: number): ReadonlySpan[] =>
  Array.from({ length: count }, (_, n) => ({
    traceId: TRACE,
    spanId: n.toString(16).padStart(16, "0"),
    name: `span ${n}`,
    kind: "internal" as const,
    startTime: T0,
    endTime: T0 + 1,
    attributes: {},
    events: [],
    status: { code: "unset" as const },
  }))

test("the body of three spans equals the fixture byte for byte", async () => {
  const made = collector()
  const { exporter: otlp } = exporter({ endpoint: `${made.url}/v1/traces` })
  await otlp!.export(THREE, RESOURCE)
  expect(made.requests).toHaveLength(1)
  expect(made.requests[0]!.headers.get("content-type")).toBe("application/json")
  expect(made.requests[0]!.body).toBe(await Bun.file(FIXTURE).text())
  expect(made.requests[0]!.body).toBe(JSON.stringify(encodeTraces(THREE, RESOURCE)))
})

test("attribute values: int as a string, double, bool, strings and arrays, non-finite doubles as strings", () => {
  const body = encodeTraces(
    [
      {
        ...THREE[0]!,
        attributes: { s: "x", i: -7, big: 2 ** 60, d: 1.5, t: true, a: [1, 2.5], e: [], nan: NaN, inf: Infinity },
      },
    ],
    {},
  )
  const attributes = body.resourceSpans[0]!.scopeSpans[0]!.spans[0]!.attributes
  expect(attributes).toEqual([
    { key: "s", value: { stringValue: "x" } },
    { key: "i", value: { intValue: "-7" } },
    { key: "big", value: { doubleValue: 2 ** 60 } },
    { key: "d", value: { doubleValue: 1.5 } },
    { key: "t", value: { boolValue: true } },
    { key: "a", value: { arrayValue: { values: [{ intValue: "1" }, { doubleValue: 2.5 }] } } },
    { key: "e", value: { arrayValue: { values: [] } } },
    { key: "nan", value: { doubleValue: "NaN" } },
    { key: "inf", value: { doubleValue: "Infinity" } },
  ])
})

test("endpoint: the config as is, the traces env as is, the base env with /v1/traces, none is off", async () => {
  const made = collector()
  await exporter(
    { endpoint: `${made.url}/custom` },
    { OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "http://no.invalid/x" },
  ).exporter!.export(spans(1), RESOURCE)
  await exporter(
    {},
    { OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: `${made.url}/traces-only`, OTEL_EXPORTER_OTLP_ENDPOINT: "http://no.invalid" },
  ).exporter!.export(spans(1), RESOURCE)
  await exporter(undefined, { OTEL_EXPORTER_OTLP_ENDPOINT: `${made.url}/` }).exporter!.export(spans(1), RESOURCE)
  expect(made.requests.map((request) => request.url)).toEqual(["/custom", "/traces-only", "/v1/traces"])
  expect(exporter({}, {}).exporter).toBeUndefined()
  expect(exporter(false, { OTEL_EXPORTER_OTLP_ENDPOINT: made.url }).exporter).toBeUndefined()
})

test("headers: from the config, else the traces env, else the env; values are percent-decoded", async () => {
  const made = collector()
  await exporter(
    { endpoint: made.url, headers: { authorization: "Bearer k" } },
    { OTEL_EXPORTER_OTLP_HEADERS: "a=1" },
  ).exporter!.export(spans(1), RESOURCE)
  await exporter(
    {},
    { OTEL_EXPORTER_OTLP_ENDPOINT: made.url, OTEL_EXPORTER_OTLP_HEADERS: "a=1,b=x%20y, c = z=1 ,bad,=no" },
  ).exporter!.export(spans(1), RESOURCE)
  await exporter(
    {},
    {
      OTEL_EXPORTER_OTLP_ENDPOINT: made.url,
      OTEL_EXPORTER_OTLP_HEADERS: "a=1",
      OTEL_EXPORTER_OTLP_TRACES_HEADERS: "t=2",
    },
  ).exporter!.export(spans(1), RESOURCE)
  const [first, second, third] = made.requests.map((request) => request.headers)
  expect(first!.get("authorization")).toBe("Bearer k")
  expect(first!.get("a")).toBeNull()
  expect([second!.get("a"), second!.get("b"), second!.get("c")]).toEqual(["1", "x y", "z=1"])
  expect([third!.get("t"), third!.get("a")]).toEqual(["2", null])
  expect(first!.get("content-type")).toBe("application/json")
  expect(parsePairs("a=1,b=x%20y")).toEqual({ a: "1", b: "x y" })
})

test("a protocol other than http/json logs the warning once and JSON is sent", async () => {
  const made = collector()
  const { exporter: otlp, messages } = exporter({ endpoint: made.url }, { OTEL_EXPORTER_OTLP_PROTOCOL: "grpc" })
  await otlp!.export(spans(1), RESOURCE)
  await otlp!.export(spans(1), RESOURCE)
  expect(messages("warn")).toEqual([
    diagnostic("HAMUR_W2038", `tracing: OTLP protocol "grpc" is not supported; Hamur sends http/json`),
  ])
  expect(JSON.parse(made.requests[1]!.body).resourceSpans).toHaveLength(1)
  expect(exporter({ endpoint: made.url }, { OTEL_EXPORTER_OTLP_PROTOCOL: "http/json" }).messages("warn")).toEqual([])
})

test("1100 spans are three requests of at most 512", async () => {
  const made = collector()
  await exporter({ endpoint: made.url }).exporter!.export(spans(1100), RESOURCE)
  const sizes = made.requests.map((request) => JSON.parse(request.body).resourceSpans[0].scopeSpans[0].spans.length)
  expect(sizes.sort((a, b) => b - a)).toEqual([512, 512, 76])
})

test("a processor batch of 512 goes out as one request", async () => {
  const made = collector()
  const { log } = logger()
  const processor = createBatchProcessor({ resource: RESOURCE, log, interval: false })
  processor.addExporter(createOtlpExporter({ endpoint: made.url }, {}, log)!)
  for (const span of spans(512)) processor.onEnd(span)
  await processor.flush()
  expect(made.requests).toHaveLength(1)
})

test("the response: 2xx is done and a partialSuccess is logged at debug", async () => {
  const made = collector()
  made.answers.push(() => Response.json({ partialSuccess: { rejectedSpans: "2", errorMessage: "x" } }))
  const { exporter: otlp, messages } = exporter({ endpoint: made.url })
  await otlp!.export(spans(3), RESOURCE)
  expect(messages("debug")).toEqual(["tracing: the collector rejected 2 spans"])
})

test("a timeout drops without a retry", async () => {
  const made = collector()
  made.answers.push(() => new Promise<Response>(() => {}))
  const { exporter: otlp } = exporter({ endpoint: made.url, timeout: 50 })
  await expect(otlp!.export(spans(1), RESOURCE)).rejects.toThrow(
    diagnostic("HAMUR_E2421", "OTLP export dropped 1 spans: timed out after 50 ms"),
  )
  expect(made.requests).toHaveLength(1)
})

test("a refused connection is retried once", async () => {
  const made = collector()
  const url = made.url
  made.stop()
  const { exporter: otlp } = exporter({ endpoint: url })
  const calls: number[] = []
  const real = globalThis.fetch
  globalThis.fetch = ((...args: Parameters<typeof fetch>) => (calls.push(1), real(...args))) as typeof fetch
  try {
    const result = otlp!.export(spans(1), RESOURCE)
    await expect(result).rejects.toThrow(/OTLP export dropped 1 spans: request failed/)
  } finally {
    globalThis.fetch = real
  }
  expect(calls).toHaveLength(2)
}, 5000)

test("the exporter's request carries no traceparent and no span is made", async () => {
  const made = collector()
  await exporter({ endpoint: made.url }).exporter!.export(spans(1), RESOURCE)
  expect(made.requests[0]!.headers.get("traceparent")).toBeNull()
  expect(made.requests[0]!.headers.get("tracestate")).toBeNull()
})

test("the exporter calls globalThis.fetch", async () => {
  const seen: string[] = []
  const real = globalThis.fetch
  globalThis.fetch = (async (input: string | URL | Request) => (
    seen.push(String(input)),
    new Response("{}")
  )) as typeof fetch
  try {
    await exporter({ endpoint: "http://collector.invalid/v1/traces" }).exporter!.export(spans(1), RESOURCE)
  } finally {
    globalThis.fetch = real
  }
  expect(seen).toEqual(["http://collector.invalid/v1/traces"])
})

test("OTEL_EXPORTER_OTLP_TIMEOUT sets the timeout", async () => {
  const made = collector()
  made.answers.push(() => new Promise<Response>(() => {}))
  const { exporter: otlp } = exporter({}, { OTEL_EXPORTER_OTLP_ENDPOINT: made.url, OTEL_EXPORTER_OTLP_TIMEOUT: "40" })
  await expect(otlp!.export(spans(1), RESOURCE)).rejects.toThrow("timed out after 40 ms")
})

test("a header name that is not valid is left out with a warning", () => {
  const { messages } = exporter({ endpoint: "http://h", headers: { "bad name": "x" } })
  expect(messages("warn")).toEqual([
    diagnostic("HAMUR_W2039", `tracing: OTLP header "bad name" is not valid and was left out`),
  ])
})

test("the error of a drop carries no endpoint", async () => {
  const made = collector()
  made.answers.push(() => new Response("no", { status: 400 }))
  const { exporter: otlp } = exporter({ endpoint: `${made.url}/secret-path?token=abc` })
  const error = await otlp!.export(spans(1), RESOURCE).catch((e: Error) => e)
  expect((error as Error).message).toBe(diagnostic("HAMUR_E2421", "OTLP export dropped 1 spans: HTTP 400"))
})

test("the resource", () => {
  const info = { name: "from-package", version: "2.0.0", sdkVersion: "0.0.1" }
  expect(createResource("cfg", info, { OTEL_SERVICE_NAME: "env" })["service.name"]).toBe("cfg")
  expect(createResource(undefined, info, { OTEL_SERVICE_NAME: "env" })["service.name"]).toBe("env")
  expect(createResource(undefined, info, {})).toEqual({
    "service.name": "from-package",
    "service.version": "2.0.0",
    "telemetry.sdk.name": "hamur",
    "telemetry.sdk.language": "webjs",
    "telemetry.sdk.version": "0.0.1",
  })
  expect(createResource(undefined, {}, {})["service.name"]).toBe("hamur-app")
  const withAttributes = createResource("cfg", info, {
    OTEL_RESOURCE_ATTRIBUTES: "deployment.environment.name=prod,service.name=attr,service.version=9",
  })
  expect(withAttributes["deployment.environment.name"]).toBe("prod")
  expect(withAttributes["service.name"]).toBe("cfg")
  expect(withAttributes["service.version"]).toBe("9")
  expect(withAttributes["telemetry.sdk.name"]).toBe("hamur")
})

test("a service name from OTEL_RESOURCE_ATTRIBUTES stands when nothing else names the service", () => {
  expect(
    createResource(undefined, { name: "pkg" }, { OTEL_RESOURCE_ATTRIBUTES: "service.name=attr" })["service.name"],
  ).toBe("attr")
})

test("a 400 is not retried", async () => {
  const made = collector()
  made.answers.push(() => new Response("bad", { status: 400 }))
  await expect(exporter({ endpoint: made.url }).exporter!.export(spans(1), RESOURCE)).rejects.toThrow("HTTP 400")
  expect(made.requests).toHaveLength(1)
})

test("encoded ids, kinds and times", () => {
  const [span] = encodeTraces(THREE.slice(0, 1), RESOURCE).resourceSpans[0]!.scopeSpans[0]!.spans
  expect(span).toMatchObject({
    traceId: TRACE,
    spanId: "00f067aa0ba902b7",
    kind: 2,
    startTimeUnixNano: "1761382800123456000",
    endTimeUnixNano: "1761382800135956000",
  })
  expect(span).not.toHaveProperty("parentSpanId")
})

const flush = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve()
}

describe("retry on the fake clock", () => {
  const real = globalThis.fetch
  let calls: string[] = []
  let answers: Response[] = []

  beforeEach(() => {
    calls = []
    answers = []
    jest.useFakeTimers()
    globalThis.fetch = (async (_url: string, init: RequestInit) => (
      calls.push(init.body as string),
      answers.shift() ?? new Response("{}")
    )) as unknown as typeof fetch
  })
  afterEach(() => {
    globalThis.fetch = real
    jest.useRealTimers()
  })

  const start = () =>
    exporter({ endpoint: "http://collector.invalid/v1/traces" })
      .exporter!.export(spans(1), RESOURCE)
      .then(
        () => "done",
        (error: Error) => error.message,
      )

  for (const status of [429, 502, 503, 504]) {
    test(`a ${status} with Retry-After: 1 is retried once after 1 s, a second one drops`, async () => {
      answers.push(new Response("", { status, headers: { "retry-after": "1" } }), new Response("", { status }))
      const result = start()
      await flush()
      expect(calls).toHaveLength(1)
      jest.advanceTimersByTime(999)
      await flush()
      expect(calls).toHaveLength(1)
      jest.advanceTimersByTime(1)
      expect(await result).toBe(diagnostic("HAMUR_E2421", `OTLP export dropped 1 spans: HTTP ${status}`))
      expect(calls).toHaveLength(2)
      expect(calls[1]).toBe(calls[0])
    })
  }

  test("without Retry-After the wait is 1 s, and a retry answered 200 is done", async () => {
    answers.push(new Response("", { status: 503 }))
    const result = start()
    await flush()
    jest.advanceTimersByTime(999)
    await flush()
    expect(calls).toHaveLength(1)
    jest.advanceTimersByTime(1)
    expect(await result).toBe("done")
    expect(calls).toHaveLength(2)
  })

  test("Retry-After is capped at 5 s", async () => {
    answers.push(new Response("", { status: 503, headers: { "retry-after": "120" } }))
    const result = start()
    await flush()
    jest.advanceTimersByTime(4999)
    await flush()
    expect(calls).toHaveLength(1)
    jest.advanceTimersByTime(1)
    expect(await result).toBe("done")
  })

  test("a 400 and a 500 are not retried", async () => {
    answers.push(new Response("", { status: 400 }))
    expect(await start()).toBe(diagnostic("HAMUR_E2421", "OTLP export dropped 1 spans: HTTP 400"))
    answers.push(new Response("", { status: 500 }))
    expect(await start()).toBe(diagnostic("HAMUR_E2421", "OTLP export dropped 1 spans: HTTP 500"))
    expect(calls).toHaveLength(2)
  })
})

describe("a collector that gives no answer, with pause", () => {
  const real = globalThis.fetch
  const START = Date.parse("2026-01-01T00:00:00Z")
  const URL = "http://collector.invalid/v1/traces"
  let calls = 0
  let answer: () => Promise<Response>

  const silent = () => Promise.reject(new DOMException("timed out", "TimeoutError"))
  const refused = () => Promise.reject(Object.assign(new Error("refused"), { code: "ECONNREFUSED" }))
  const fine = async () => new Response("{}")
  const at = (ms: number) => void setSystemTime(new Date(START + ms))
  const dropped = (reason: string) => diagnostic("HAMUR_E2421", `OTLP export dropped 1 spans: ${reason}`)

  beforeEach(() => {
    calls = 0
    answer = silent
    at(0)
    globalThis.fetch = (async () => (calls++, answer())) as unknown as typeof fetch
  })
  afterEach(() => {
    globalThis.fetch = real
    setSystemTime()
  })

  function sender(pause = true) {
    const otlp = createOtlpExporter({ endpoint: URL }, {}, logger().log, pause)!
    return () =>
      otlp.export(spans(1), RESOURCE).then(
        () => "quiet",
        (error: Error) => error.message,
      )
  }

  test("a timeout stops the posts for 30 s, then one is tried; only the start is reported", async () => {
    const send = sender()
    expect(await send()).toBe(dropped("timed out after 10000 ms; exports pause for 30 s"))
    at(29_999)
    expect([await send(), await send()]).toEqual(["quiet", "quiet"])
    expect(calls).toBe(1)
    at(30_000)
    expect(await send()).toBe("quiet")
    expect(calls).toBe(2)
    at(59_999)
    await send()
    expect(calls).toBe(2)
    answer = fine
    at(60_000)
    await send()
    await send()
    expect(calls).toBe(4)
    answer = silent
    expect(await send()).toBe(dropped("timed out after 10000 ms; exports pause for 30 s"))
  })

  test("posts that fail side by side report one start, and one of them tries again", async () => {
    const send = sender()
    const first = await Promise.all([send(), send()])
    expect(first.filter((result) => result === "quiet")).toHaveLength(1)
    expect(calls).toBe(2)
    at(30_000)
    await Promise.all([send(), send(), send()])
    expect(calls).toBe(3)
  })

  test("a refused connection is retried before the pause, and tried once after it", async () => {
    answer = refused
    const send = sender()
    expect(await send()).toBe(dropped("request failed (ECONNREFUSED); exports pause for 30 s"))
    expect(calls).toBe(2)
    at(31_000)
    expect(await send()).toBe("quiet")
    expect(calls).toBe(3)
  }, 5000)

  for (const status of [429, 503]) {
    test(`a ${status} keeps the retry and starts no pause`, async () => {
      answer = async () => new Response("", { status, headers: { "retry-after": "0" } })
      const send = sender()
      expect([await send(), await send()]).toEqual([dropped(`HTTP ${status}`), dropped(`HTTP ${status}`)])
      expect(calls).toBe(4)
    })
  }

  test("without pause every post waits for the collector", async () => {
    const send = sender(false)
    expect([await send(), await send()]).toEqual([
      dropped("timed out after 10000 ms"),
      dropped("timed out after 10000 ms"),
    ])
    expect(calls).toBe(2)
  })

  test("metrics pause with delta temporality, logs without their timer", async () => {
    const snapshot = {
      start: START,
      time: START,
      metrics: [{ name: "n", description: "", unit: "", type: "counter" as const, points: [] }],
    }
    for (const [temporality, expected] of [
      ["delta", 1],
      ["cumulative", 2],
    ] as const) {
      calls = 0
      const otlp = createOtlpMetricExporter({ endpoint: URL }, {}, logger().log, RESOURCE, temporality)!
      for (let i = 0; i < 2; i++) await otlp.export(snapshot).catch(() => {})
      expect(calls).toBe(expected)
    }
    for (const [timer, expected] of [
      [false, 1],
      [true, 2],
    ] as const) {
      calls = 0
      const { log } = logger()
      const sink = createOtlpLogSink({ endpoint: URL, batch: 1 }, {}, log, { resource: RESOURCE, timer })!
      for (let i = 0; i < 2; i++) {
        sink.write({ level: "info", time: START, msg: "m", bindings: {}, fields: {} })
        await sink.flush!()
      }
      expect(calls).toBe(expected)
    }
  })
})
