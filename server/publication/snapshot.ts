import { types } from 'node:util'
import * as z from 'zod'
import { Claim, Evidence, LIMITS, VerificationId, safeParseContract, type PublicationGate } from '../../shared/contracts'

/** Bounded plain-data copy: never invokes input getters, proxies or JSON hooks. */
export function plainSnapshot<T>(input: T): T {
  let budget = 300_000
  const seen = new Set<object>()
  const copy = (x: unknown, depth: number): unknown => {
    if (--budget < 0 || depth > 32) throw new Error('data limit')
    if (x === null || typeof x !== 'object') {
      if (x === null || x === undefined || ['string', 'boolean', 'number'].includes(typeof x)) return x
      throw new Error('not data')
    }
    if (types.isProxy(x) || seen.has(x)) throw new Error('not plain data')
    const array = Array.isArray(x)
    if (!array && Object.getPrototypeOf(x) !== Object.prototype && Object.getPrototypeOf(x) !== null) throw new Error('not plain data')
    if (array && (x as unknown[]).length > budget) throw new Error('array limit')
    const keys = Reflect.ownKeys(x)
    if (keys.length > budget) throw new Error('object limit')
    seen.add(x)
    const out: Record<string, unknown> | unknown[] = array ? [] : Object.create(null)
    for (const key of keys) {
      if (array && key === 'length') continue
      if (typeof key !== 'string') throw new Error('not JSON')
      const d = Object.getOwnPropertyDescriptor(x, key)!
      if (!('value' in d) || !d.enumerable) throw new Error('not data')
      if (array && !/^(0|[1-9][0-9]*)$/.test(key)) throw new Error('array property')
      Object.defineProperty(out, key, { value: copy(d.value, depth + 1), enumerable: true })
    }
    if (array && Object.keys(out).length !== (x as unknown[]).length) throw new Error('sparse array')
    seen.delete(x)
    return Object.freeze(out)
  }
  return copy(input, 0) as T
}

const Candidate = z.strictObject({
  verificationId: VerificationId,
  claims: z.array(Claim).min(1).max(LIMITS.claimsPerMessage),
  evidence: z.array(Evidence).max(LIMITS.evidencePerMessage),
})
export type PublicationCandidate = Parameters<PublicationGate>[0]

export function candidateSnapshot(input: unknown): PublicationCandidate | null {
  try {
    const parsed = Candidate.safeParse(plainSnapshot(input))
    if (!parsed.success) return null
    // Public parsers also enforce plain data, resource limits and valid Unicode.
    if (parsed.data.claims.some((c) => !safeParseContract('Claim', c).ok) ||
        parsed.data.evidence.some((e) => !safeParseContract('Evidence', e).ok)) return null
    return plainSnapshot(parsed.data)
  } catch {
    return null
  }
}
