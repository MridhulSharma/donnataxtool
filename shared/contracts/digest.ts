/**
 * Content digests, used to bind a verification to the exact claim and
 * evidence content it verified.
 *
 * WHAT A DIGEST DOES. `contentDigest(x)` is SHA-256 over the canonical JSON of
 * `x`. If a claim's explanation, value or evidence list changes by one
 * character after verification, its digest changes, and a publication that
 * carries the old verification no longer matches. The schemas check this
 * inside every `verified-result` and `partial-result`.
 *
 * WHAT IT DOES NOT DO. A digest is not a signature. Anyone who can write an
 * event can recompute a digest over altered content. Authenticity comes
 * from where a VerificationResult is obtained: the publication gate (A-08)
 * uses only results it received from the verifier itself, compares their
 * digests with the content in the trusted store, and never trusts a digest
 * a model or a client supplied. See docs/AGENT_CONTRACTS.md, "Publication binding".
 *
 * Canonical form: RFC 8785 (JSON Canonicalization Scheme) for the values these
 * contracts allow: object keys sorted by UTF-16 code unit, no whitespace,
 * strings and finite numbers serialised as ECMAScript's JSON.stringify does,
 * properties whose value is `undefined` omitted. A non-JavaScript
 * implementation must follow RFC 8785 to reproduce the same digest.
 *
 * Input domain and errors. RFC 8785 §3.2.2.2 requires canonicalization to
 * FAIL on invalid Unicode. `canonicalJson` and `contentDigest` therefore
 * throw a TypeError for an unpaired UTF-16 surrogate in any string or
 * property name, at any depth, as they do for NaN, ±Infinity, a cycle or a
 * value JSON cannot represent. Nothing is normalised or replaced. The public
 * parsers refuse such strings before any digest is computed
 * (`invalid_unicode`), so contract content is always inside this domain.
 *
 * `utf8Bytes` and `sha256Hex` are lower-level byte helpers, not canonical
 * JSON: `utf8Bytes` encodes exactly as TextEncoder does (an unpaired
 * surrogate becomes U+FFFD) and `sha256Hex` hashes whatever bytes it is given.
 *
 * Pure arithmetic: no WebCrypto, no node:crypto, so it runs synchronously
 * in the browser, Node and serverless alike.
 */
import * as z from 'zod'

export const DIGEST_METHOD = 'rfc8785-sha256' as const

export const Sha256Hex = z
  .string()
  .regex(/^[0-9a-f]{64}$/, 'Expected a lowercase hexadecimal SHA-256 digest.')
  .brand<'Sha256Hex'>()
export type Sha256Hex = z.infer<typeof Sha256Hex>

/**
 * True when `text` is well-formed UTF-16: every high surrogate is followed by a
 * low surrogate and every low surrogate follows a high one. (String.prototype
 * .isWellFormed, written out so the contracts need only ES2023.)
 */
export function isWellFormedUnicode(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i)
    if (unit < 0xd800 || unit > 0xdfff) continue
    if (unit > 0xdbff) return false // low surrogate with no high one before it
    const next = text.charCodeAt(i + 1) // NaN past the end
    if (!(next >= 0xdc00 && next <= 0xdfff)) return false
    i++
  }
  return true
}

function canonicalString(text: string): string {
  if (!isWellFormedUnicode(text)) throw new TypeError('Invalid Unicode (an unpaired surrogate) has no canonical JSON form (RFC 8785 §3.2.2.2).')
  return JSON.stringify(text)
}

/**
 * RFC 8785 canonical JSON. Throws a TypeError on anything outside its domain:
 * an unpaired surrogate in a string or key, NaN, ±Infinity, a cycle, or a value
 * JSON cannot represent (function, symbol, bigint, undefined at the root).
 */
export function canonicalJson(value: unknown, seen: Set<object> = new Set()): string {
  if (typeof value === 'string') return canonicalString(value)
  if (value === null || typeof value === 'boolean') return JSON.stringify(value)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('Non-finite number has no canonical JSON form.')
    return JSON.stringify(value)
  }
  if (typeof value !== 'object') throw new TypeError(`A ${typeof value} has no canonical JSON form.`)
  if (seen.has(value)) throw new TypeError('A cyclic value has no canonical JSON form.')
  seen.add(value)
  try {
    if (Array.isArray(value)) {
      return `[${value.map((item) => canonicalJson(item === undefined ? null : item, seen)).join(',')}]`
    }
    const record = value as Record<string, unknown>
    const parts: string[] = []
    for (const key of Object.keys(record).sort()) {
      const child = record[key]
      if (child === undefined) continue
      parts.push(`${canonicalString(key)}:${canonicalJson(child, seen)}`)
    }
    return `{${parts.join(',')}}`
  } finally {
    seen.delete(value)
  }
}

/** UTF-8 bytes of a string. A lone surrogate becomes U+FFFD, as TextEncoder does. */
export function utf8Bytes(text: string): Uint8Array {
  const out: number[] = []
  for (let i = 0; i < text.length; i++) {
    let cp = text.charCodeAt(i)
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (next - 0xdc00)
        i++
      } else cp = 0xfffd
    } else if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd
    if (cp < 0x80) out.push(cp)
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f))
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f))
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f))
  }
  return Uint8Array.from(out)
}

const K = Uint32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

/** SHA-256 (FIPS 180-4) of a byte array, as lowercase hex. */
export function sha256Hex(bytes: Uint8Array): string {
  const bitLength = bytes.length * 8
  const padded = new Uint8Array((((bytes.length + 9 + 63) >> 6) << 6))
  padded.set(bytes)
  padded[bytes.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(padded.length - 8, Math.floor(bitLength / 0x100000000))
  view.setUint32(padded.length - 4, bitLength >>> 0)

  const h = Uint32Array.from([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19])
  const w = new Uint32Array(64)
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n))
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let t = 0; t < 16; t++) w[t] = view.getUint32(offset + t * 4)
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3)
      const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10)
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0
    }
    let [a, b, c, d, e, f, g, hh] = h
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const t1 = (hh + S1 + ch + K[t] + w[t]) >>> 0
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const t2 = (S0 + maj) >>> 0
      hh = g
      g = f
      f = e
      e = (d + t1) >>> 0
      d = c
      c = b
      b = a
      a = (t1 + t2) >>> 0
    }
    h[0] = (h[0] + a) >>> 0
    h[1] = (h[1] + b) >>> 0
    h[2] = (h[2] + c) >>> 0
    h[3] = (h[3] + d) >>> 0
    h[4] = (h[4] + e) >>> 0
    h[5] = (h[5] + f) >>> 0
    h[6] = (h[6] + g) >>> 0
    h[7] = (h[7] + hh) >>> 0
  }
  return Array.from(h, (x) => x.toString(16).padStart(8, '0')).join('')
}

/** The digest that binds verification to content: SHA-256 of the canonical JSON. Throws as canonicalJson does. */
export function contentDigest(value: unknown): Sha256Hex {
  return sha256Hex(utf8Bytes(canonicalJson(value))) as Sha256Hex
}
