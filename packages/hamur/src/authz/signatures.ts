export type ExtensionType = "decimal" | "ipaddr" | "datetime" | "duration"

export const BOOL = { kind: "bool", value: null } as const
export const LONG = { kind: "long" } as const
export const extension = (name: ExtensionType) => ({ kind: "extension", name }) as const

interface Signature {
  readonly self: ExtensionType
  readonly arg: ExtensionType | null
  readonly variadic?: boolean
  readonly result: typeof BOOL | typeof LONG | ReturnType<typeof extension>
}

const signatures = {
  lessThan: { self: "decimal", arg: "decimal", result: BOOL },
  lessThanOrEqual: { self: "decimal", arg: "decimal", result: BOOL },
  greaterThan: { self: "decimal", arg: "decimal", result: BOOL },
  greaterThanOrEqual: { self: "decimal", arg: "decimal", result: BOOL },
  isIpv4: { self: "ipaddr", arg: null, result: BOOL },
  isIpv6: { self: "ipaddr", arg: null, result: BOOL },
  isLoopback: { self: "ipaddr", arg: null, result: BOOL },
  isMulticast: { self: "ipaddr", arg: null, result: BOOL },
  isInRange: { self: "ipaddr", arg: "ipaddr", variadic: true, result: BOOL },
  offset: { self: "datetime", arg: "duration", result: extension("datetime") },
  durationSince: { self: "datetime", arg: "datetime", result: extension("duration") },
  toDate: { self: "datetime", arg: null, result: extension("datetime") },
  toTime: { self: "datetime", arg: null, result: extension("duration") },
  toMilliseconds: { self: "duration", arg: null, result: LONG },
  toSeconds: { self: "duration", arg: null, result: LONG },
  toMinutes: { self: "duration", arg: null, result: LONG },
  toHours: { self: "duration", arg: null, result: LONG },
  toDays: { self: "duration", arg: null, result: LONG },
} satisfies Record<string, Signature>

export type ExtensionMethod = keyof typeof signatures
export const EXTENSION_SIGNATURES: ReadonlyMap<string, Signature> = new Map(Object.entries(signatures))
