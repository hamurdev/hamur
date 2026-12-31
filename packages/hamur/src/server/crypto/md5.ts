const SHIFTS = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21]
const SINES = Int32Array.from({ length: 64 }, (_, at) => Math.floor(2 ** 32 * Math.abs(Math.sin(at + 1))))

/** RFC 1321 MD5, which Web Crypto lacks: for a `Content-MD5` that a protocol asks for, never for security. */
export function md5(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const length = (((bytes.length + 8) >>> 6) + 1) << 6
  const padded = new Uint8Array(length)
  padded.set(bytes)
  padded[bytes.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(length - 8, bytes.length << 3, true)
  view.setUint32(length - 4, bytes.length >>> 29, true)
  const state = Int32Array.of(0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476)
  for (let block = 0; block < length; block += 64) {
    let [a, b, c, d] = state as unknown as [number, number, number, number]
    for (let at = 0; at < 64; at++) {
      const round = at >> 4
      const mixed =
        round === 0 ? (b & c) | (~b & d) : round === 1 ? (d & b) | (~d & c) : round === 2 ? b ^ c ^ d : c ^ (b | ~d)
      const word = round === 0 ? at : round === 1 ? 5 * at + 1 : round === 2 ? 3 * at + 5 : 7 * at
      const sum = (a + mixed + SINES[at]! + view.getInt32(block + (word % 16) * 4, true)) | 0
      const shift = SHIFTS[round * 4 + (at % 4)]!
      a = d
      d = c
      c = b
      b = (b + ((sum << shift) | (sum >>> (32 - shift)))) | 0
    }
    state[0]! += a
    state[1]! += b
    state[2]! += c
    state[3]! += d
  }
  const digest = new DataView(new ArrayBuffer(16))
  state.forEach((word, at) => digest.setInt32(at * 4, word, true))
  return new Uint8Array(digest.buffer)
}
