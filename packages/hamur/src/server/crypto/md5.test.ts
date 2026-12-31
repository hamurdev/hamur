import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { md5 } from "./md5.ts"

test("md5 gives the digest of node:crypto at every length around a block, and for a large input", () => {
  const bytes = Uint8Array.from({ length: 1_000_003 }, (_, at) => (at * 31 + (at >> 8)) % 256)
  for (const length of [...Array(200).keys(), bytes.length]) {
    const input = bytes.subarray(0, length)
    expect(Buffer.from(md5(input)).toString("hex"), String(length)).toBe(createHash("md5").update(input).digest("hex"))
  }
})
