/**
 * Donna agent contracts: the public entry point.
 *
 *   import { safeParseContract, parseContractJson, type AgentEvent } from '../shared/contracts'
 *
 * Every schema is a zod schema and the single source of its TypeScript type.
 * Prefer the two parse functions below to calling a schema directly: they
 * check the contract version first, bound the input size, and return a
 * result you must inspect rather than throwing.
 */
import type * as z from 'zod'
import { CaseState } from './case'
import { Claim } from './claims'
import { AgentEvent, AgentEventStream, ApiErrorResponse, ClientRequest } from './events'
import { Evidence } from './evidence'
import { isWellFormedUnicode } from './digest'
import { LIMITS } from './primitives'
import { ToolCallRequest, ToolResult } from './tools'
import { VerificationResult } from './verification'
import { isSupportedContractVersion } from './version'

export * from './version'
export * from './digest'
export * from './primitives'
export * from './case'
export * from './evidence'
export * from './tools'
export * from './claims'
export * from './verification'
export * from './events'

/**
 * Every contract a caller may parse by name. The first eight are top-level
 * wire messages and carry `contractVersion`; Evidence and Claim are parts of
 * them, exposed for tests and for the verifier.
 */
export const CONTRACT_SCHEMAS = {
  CaseState,
  ToolCallRequest,
  ToolResult,
  VerificationResult,
  AgentEvent,
  AgentEventStream,
  ClientRequest,
  ApiErrorResponse,
  Evidence,
  Claim,
} as const

export type ContractName = keyof typeof CONTRACT_SCHEMAS
export type ContractOf<N extends ContractName> = z.infer<(typeof CONTRACT_SCHEMAS)[N]>

const UNVERSIONED: readonly ContractName[] = ['Evidence', 'Claim']

export interface ValidationIssue {
  /**
   * Path into the input, e.g. "result.evidence.0.data.range". Built from the
   * schema's own field names and array indices; a segment that is not a plain
   * identifier or index is replaced by "?". Empty for the root.
   */
  path: string
  /** A stable code: the validator's issue code ("invalid_type", "unrecognized_keys", "custom", …) or one of ours. */
  code: string
  /**
   * A fixed description of the rule broken. Never contains an input value or
   * an input key: unexpected keys are reported by count, not by name.
   */
  message: string
}

export type ParseFailureCode = 'unsupported-contract-version' | 'invalid-schema' | 'invalid-json' | 'payload-too-large'

export type ParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: ParseFailureCode; issues: ValidationIssue[] }

function fail(code: ParseFailureCode, issues: ValidationIssue[] = []): { ok: false; code: ParseFailureCode; issues: ValidationIssue[] } {
  return { ok: false, code, issues: issues.slice(0, LIMITS.validationIssuesReported) }
}

/* ------------------------------------------------------------------ *
 * Plain-data inspection
 * ------------------------------------------------------------------ */

/** Nesting deeper than any contract needs. */
const MAX_DEPTH = 32
/** Values (including containers) inspected in total. More than any 512 KiB message can hold. */
const MAX_NODES = 300_000

type Inspection = 'ok' | 'not_plain_data' | 'invalid_unicode'

/**
 * Inspects `input` before any validator sees it, and returns:
 *
 *   'ok'               plain JSON-shaped data within bounds
 *   'invalid_unicode'  a string or key holds an unpaired UTF-16 surrogate
 *   'not_plain_data'   anything else outside the JSON data model
 *
 * Plain JSON-shaped data is: null, booleans, numbers (the schema judges NaN
 * and Infinity), well-formed strings, DENSE arrays, and objects whose
 * prototype is Object.prototype or null holding only enumerable own data
 * properties with string keys; no cycles; at most 32 levels deep and
 * 300,000 values in total.
 *
 * Resource bounds are checked against DECLARED sizes before iterating: an
 * array's `length` and an object's key count are charged against the
 * remaining value budget first, so `Array(4294967295)` is refused in
 * constant time. An array must then have exactly `length` own index
 * properties plus `length` itself, each index an enumerable data property:
 * no holes, no accessor elements, no extra named properties.
 *
 * Property values are read from DESCRIPTORS, never through a getter, so an
 * accessor is refused without being run. A Proxy's traps do run during
 * inspection; the caller catches whatever they throw.
 */
function inspect(input: unknown): Inspection {
  let nodes = 0
  const stack = new Set<object>()
  const visit = (value: unknown, depth: number): Inspection => {
    if (++nodes > MAX_NODES || depth > MAX_DEPTH) return 'not_plain_data'
    if (value === null) return 'ok'
    const kind = typeof value
    if (kind === 'string') return isWellFormedUnicode(value as string) ? 'ok' : 'invalid_unicode'
    if (kind === 'number' || kind === 'boolean') return 'ok'
    if (kind !== 'object') return 'not_plain_data' // undefined, bigint, symbol, function
    const object = value as object
    if (stack.has(object)) return 'not_plain_data'
    const isArray = Array.isArray(object)
    const proto = Object.getPrototypeOf(object)
    if (isArray ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) return 'not_plain_data'
    stack.add(object)
    try {
      if (isArray) {
        const lengthDescriptor = Object.getOwnPropertyDescriptor(object, 'length')
        const length: unknown = lengthDescriptor && 'value' in lengthDescriptor ? lengthDescriptor.value : undefined
        // Charge the declared length first: never iterate a length the budget cannot pay for.
        if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0 || length > MAX_NODES - nodes) {
          return 'not_plain_data'
        }
        // Dense, and nothing but indices: own keys are exactly 0..length-1 plus 'length'.
        // ownKeys lists only properties that exist, so a sparse array costs no more than a dense one.
        if (Reflect.ownKeys(object).length !== length + 1) return 'not_plain_data'
        for (let i = 0; i < length; i++) {
          const descriptor = Object.getOwnPropertyDescriptor(object, String(i))
          if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) return 'not_plain_data'
          const result = visit(descriptor.value, depth + 1)
          if (result !== 'ok') return result
        }
        return 'ok'
      }
      const keys = Reflect.ownKeys(object)
      if (keys.length > MAX_NODES - nodes) return 'not_plain_data'
      for (const key of keys) {
        if (typeof key !== 'string') return 'not_plain_data'
        if (!isWellFormedUnicode(key)) return 'invalid_unicode'
        const descriptor = Object.getOwnPropertyDescriptor(object, key)
        if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) return 'not_plain_data' // accessor: refused, never run
        const result = visit(descriptor.value, depth + 1)
        if (result !== 'ok') return result
      }
      return 'ok'
    } finally {
      stack.delete(object)
    }
  }
  return visit(input, 0)
}

const NOT_PLAIN: ValidationIssue = {
  path: '',
  code: 'not_plain_data',
  message: 'Input must be plain JSON data: dense arrays, no accessors, symbols, class instances or cycles, within depth and size bounds.',
}

const INVALID_UNICODE: ValidationIssue = {
  path: '',
  code: 'invalid_unicode',
  message: 'A string or key contains an unpaired UTF-16 surrogate, which is not valid Unicode.',
}

/** Finds a `contractVersion` that is present but not supported, anywhere a top-level message keeps one. */
function unsupportedVersion(name: ContractName, input: unknown): ValidationIssue | null {
  if (UNVERSIONED.includes(name)) return null
  const items = name === 'AgentEventStream' && Array.isArray(input) ? input : [input]
  for (let i = 0; i < items.length; i++) {
    const item: unknown = items[i]
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue
    // Already proven a data property by inspect(), so reading it runs no code; arrays are dense and bounded.
    if (!Object.prototype.hasOwnProperty.call(item, 'contractVersion')) continue
    const version = (item as { contractVersion: unknown }).contractVersion
    if (!isSupportedContractVersion(version)) {
      return {
        path: name === 'AgentEventStream' ? `${i}.contractVersion` : 'contractVersion',
        code: 'unsupported_contract_version',
        message: 'This contract version is not supported by this build.',
      }
    }
  }
  return null
}

/* ------------------------------------------------------------------ *
 * Redaction
 * ------------------------------------------------------------------ */

/** Fixed wording per validator code. The validator's own text is never returned: it can quote input keys. */
const SAFE_MESSAGES: Record<string, string> = {
  invalid_type: 'Wrong type, or a required field is missing.',
  too_big: 'Too large or too long.',
  too_small: 'Too small, too short or empty.',
  invalid_format: 'Wrong format.',
  not_multiple_of: 'Not an allowed increment.',
  unrecognized_keys: 'Unexpected field(s) present.',
  invalid_union: 'Matches none of the allowed variants.',
  invalid_key: 'Invalid key.',
  invalid_element: 'Invalid element.',
  invalid_value: 'Not one of the allowed values.',
}

const SAFE_SEGMENT = /^[A-Za-z][A-Za-z0-9]{0,63}$/

function redact(issue: z.core.$ZodIssue): ValidationIssue {
  const path = issue.path
    .map((segment) => (typeof segment === 'number' || (typeof segment === 'string' && SAFE_SEGMENT.test(segment)) ? String(segment) : '?'))
    .join('.')
  // Custom issues carry messages written in these contracts, which interpolate only schema values.
  const message = issue.code === 'custom' ? issue.message.slice(0, 200) : (SAFE_MESSAGES[issue.code] ?? 'Invalid.')
  const count = issue.code === 'unrecognized_keys' ? ` (${issue.keys.length})` : ''
  return { path, code: issue.code, message: message + count }
}

/* ------------------------------------------------------------------ *
 * Parsing
 * ------------------------------------------------------------------ */

/**
 * Validate a JavaScript value against a named contract.
 *
 * Guarantees, for ANY input:
 *   - it returns; it never throws (an exception during inspection becomes
 *     `invalid-schema` with code `uninspectable_input`, and the exception is
 *     discarded);
 *   - it never coerces or strips: an unexpected field, a numeric parcel id,
 *     NaN or Infinity is an error;
 *   - it never invokes a getter on a plain object (accessors are refused by
 *     inspecting descriptors);
 *   - arrays are dense and bounded: a declared length is charged against the
 *     value budget before any iteration, so a sparse or huge array is refused
 *     in constant time (`not_plain_data`);
 *   - strings and keys are well-formed Unicode (`invalid_unicode` otherwise),
 *     so every accepted value can be hashed with contentDigest;
 *   - issues never contain input values or input key names;
 *   - on success, `value` is a fresh copy built by the validator, not the
 *     caller's object.
 *
 * It does NOT guarantee:
 *   - safety against a Proxy, whose traps run during inspection (they are
 *     caught, but they run);
 *   - an aggregate byte limit: strings and arrays are bounded per field, but
 *     only parseContractJson caps total size. Wire input belongs in
 *     parseContractJson, behind the backend's own transport limit.
 */
export function safeParseContract<N extends ContractName>(name: N, input: unknown): ParseResult<ContractOf<N>> {
  try {
    const inspection = inspect(input)
    if (inspection === 'invalid_unicode') return fail('invalid-schema', [INVALID_UNICODE])
    if (inspection !== 'ok') return fail('invalid-schema', [NOT_PLAIN])
    const version = unsupportedVersion(name, input)
    if (version) return fail('unsupported-contract-version', [version])

    const schema = CONTRACT_SCHEMAS[name] as unknown as z.ZodType<ContractOf<N>>
    const parsed = schema.safeParse(input)
    if (parsed.success) return { ok: true, value: parsed.data }
    return fail('invalid-schema', parsed.error.issues.map(redact))
  } catch {
    return fail('invalid-schema', [
      { path: '', code: 'uninspectable_input', message: 'The input could not be inspected safely.' },
    ])
  }
}

/** UTF-8 encoded length of a string, without TextEncoder (so it needs no DOM or Node types). */
export function utf8ByteLength(text: string): number {
  let bytes = 0
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i)
    if (unit < 0x80) bytes += 1
    else if (unit < 0x800) bytes += 2
    else if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4
        i++
      } else bytes += 3
    } else bytes += 3
  }
  return bytes
}

/** The size limit applied to a contract received as JSON text. */
export function byteLimitFor(name: ContractName): number {
  return name === 'ClientRequest' ? LIMITS.clientRequestBytes : LIMITS.messageBytes
}

/**
 * Validate JSON text, as received over the wire. Checks the size BEFORE
 * parsing, so an oversized body is refused without being read into objects.
 */
export function parseContractJson<N extends ContractName>(
  name: N,
  text: string,
  maxBytes: number = byteLimitFor(name),
): ParseResult<ContractOf<N>> {
  // UTF-8 never takes fewer bytes than the string has UTF-16 code units, so
  // the cheap length test refuses a giant body without walking all of it.
  if (text.length > maxBytes || utf8ByteLength(text) > maxBytes) {
    return fail('payload-too-large', [{ path: '', code: 'too_big', message: `Body exceeds ${maxBytes} bytes.` }])
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return fail('invalid-json', [{ path: '', code: 'invalid_json', message: 'Body is not valid JSON.' }])
  }
  return safeParseContract(name, value)
}
