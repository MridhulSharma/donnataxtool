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
import { LIMITS } from './primitives'
import { ToolCallRequest, ToolResult } from './tools'
import { VerificationResult } from './verification'
import { isSupportedContractVersion } from './version'

export * from './version'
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
  /** Dotted path into the input, e.g. "result.evidence.0.data.range". Empty for the root. */
  path: string
  /** The validator's issue code, e.g. "invalid_type", "unrecognized_keys", "custom". */
  code: string
  message: string
}

export type ParseFailureCode = 'unsupported-contract-version' | 'invalid-schema' | 'invalid-json' | 'payload-too-large'

export type ParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: ParseFailureCode; issues: ValidationIssue[] }

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

function fail(code: ParseFailureCode, issues: ValidationIssue[] = []): { ok: false; code: ParseFailureCode; issues: ValidationIssue[] } {
  return { ok: false, code, issues: issues.slice(0, LIMITS.validationIssuesReported) }
}

/** Finds a `contractVersion` that is present but not supported, anywhere a top-level message keeps one. */
function unsupportedVersion(name: ContractName, input: unknown): ValidationIssue | null {
  if (UNVERSIONED.includes(name)) return null
  const items = name === 'AgentEventStream' && Array.isArray(input) ? input : [input]
  for (let i = 0; i < items.length; i++) {
    const item: unknown = items[i]
    if (item === null || typeof item !== 'object' || !('contractVersion' in item)) continue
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

/**
 * Validate a JavaScript value against a named contract.
 *
 * Never throws, never coerces, never strips: an unexpected field is an error,
 * a numeric parcel id is an error, NaN and Infinity are errors. On success
 * `value` is the input, typed. Issue messages describe the rule broken and
 * do not echo input values.
 */
export function safeParseContract<N extends ContractName>(name: N, input: unknown): ParseResult<ContractOf<N>> {
  const version = unsupportedVersion(name, input)
  if (version) return fail('unsupported-contract-version', [version])

  const schema = CONTRACT_SCHEMAS[name] as unknown as z.ZodType<ContractOf<N>>
  const parsed = schema.safeParse(input)
  if (parsed.success) return { ok: true, value: parsed.data }
  return fail(
    'invalid-schema',
    parsed.error.issues.map((issue) => ({
      path: clip(issue.path.map(String).join('.'), 200),
      code: issue.code,
      message: clip(issue.message, 200),
    })),
  )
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
