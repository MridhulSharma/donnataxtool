/**
 * What the model is offered, derived from contract 0.2 rather than restated.
 *
 *   - Donna's eleven tools: names and argument schemas come from the options of
 *     `ToolCallRequest`. The model supplies arguments only; the envelope
 *     (contract version, tool-call, session and investigation ids) is the
 *     application's.
 *   - Three control tools end a turn without running anything: submit claims,
 *     ask the homeowner a question of a known kind, or stop.
 *   - Claims are `Claim` without `claimId`, which the application issues.
 *
 * Schemas are sent without `strict`: some contract patterns (Unicode property
 * escapes in the address pattern) are not guaranteed to be supported by
 * constrained decoding. Every proposal is validated against the contract here,
 * whatever the model was told.
 */
import type Anthropic from '@anthropic-ai/sdk'
import * as z from 'zod'
import { Claim, LIMITS, QuestionKind, ToolCallRequest, type ToolName } from '../../shared/contracts'
import { SEMANTIC_REASONS } from '../verification/semantic'

type JsonObject = Record<string, unknown>

const jsonSchema = (schema: z.ZodType): JsonObject => {
  const out = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as JsonObject
  delete out.$schema
  return out
}

/** One-line descriptions the model reads. Exhaustive over ToolName by type. */
const DESCRIPTIONS: Readonly<Record<ToolName, string>> = Object.freeze({
  lookupParcel: 'Look up a parcel by its ten-digit id or by address text for the requested fiscal year.',
  valueBySales: 'Estimate a value range for the confirmed parcel from comparable sales.',
  assess: 'Compare the confirmed parcel’s assessment with similar properties (supporting material only).',
  checkRecord: 'Check the confirmed parcel’s public record for facts worth asking the assessors about.',
  rankGrounds: 'Rank abatement grounds from evidence already collected.',
  exemptionLeads: 'List exemptions worth checking for the confirmed parcel (never an eligibility decision).',
  atbEntryFee: 'The Appellate Tax Board entry fee for the confirmed parcel.',
  nextFilingDeadline: 'The next abatement filing deadline, Boston time.',
  appealTimeline: 'Dates after filing, counted from the homeowner’s reported filing date.',
  buildCaseSummary: 'Build a draft case summary from selected evidence ids.',
  buildEvidencePacket: 'Build a draft evidence packet from selected evidence ids.',
})

type ToolOption = { shape: { tool: { value: ToolName }; args: z.ZodType } }
const OPTIONS = ToolCallRequest.options as unknown as readonly ToolOption[]

/** Each tool's argument schema, from the contract. */
export const TOOL_ARGS: ReadonlyMap<ToolName, z.ZodType> = new Map(OPTIONS.map((o) => [o.shape.tool.value, o.shape.args]))

export const CONTROL = Object.freeze({
  claims: 'submit_claims',
  clarification: 'request_clarification',
  stop: 'stop_investigation',
} as const)
export type ControlTool = (typeof CONTROL)[keyof typeof CONTROL]
export const CONTROL_TOOLS: ReadonlySet<string> = new Set(Object.values(CONTROL))

/** Claim without claimId, as a JSON schema: remove the property from each top-level variant. */
function proposedClaimJsonSchema(): JsonObject {
  const claim = jsonSchema(Claim)
  const variants = (claim.oneOf ?? claim.anyOf) as JsonObject[] | undefined
  if (!Array.isArray(variants)) throw new Error('Claim schema has no variants')
  for (const v of variants) {
    const props = v.properties as JsonObject
    delete props.claimId
    v.required = (v.required as string[]).filter((k) => k !== 'claimId')
  }
  return claim
}

function controlTools(): Anthropic.Tool[] {
  return [
    {
      name: CONTROL.claims,
      description: 'Finish with structured claims for verification. Each claim cites evidence ids you were given. Claim ids are issued by the application: never include one.',
      input_schema: {
        type: 'object',
        properties: { claims: { type: 'array', minItems: 1, maxItems: LIMITS.claimsPerMessage, items: proposedClaimJsonSchema() } },
        required: ['claims'],
        additionalProperties: false,
      },
    },
    {
      name: CONTROL.clarification,
      description: 'Ask the homeowner a question of one of the known kinds; the interface supplies the words.',
      input_schema: {
        type: 'object',
        properties: { question: { type: 'string', enum: [...QuestionKind.options] } },
        required: ['question'],
        additionalProperties: false,
      },
    },
    {
      name: CONTROL.stop,
      description: 'Stop without claims when nothing further can be established.',
      input_schema: { type: 'object', properties: {}, additionalProperties: false },
    },
  ]
}

function donnaTools(): Anthropic.Tool[] {
  return OPTIONS.map((o) => {
    const name = o.shape.tool.value
    return { name, description: DESCRIPTIONS[name], input_schema: jsonSchema(o.shape.args) as Anthropic.Tool['input_schema'] }
  })
}

/** Built once and frozen: the same bytes every call. */
export const GENERATION_TOOLS: readonly Anthropic.Tool[] = Object.freeze([...donnaTools(), ...controlTools()])

/** The critic's answer shape, for structured output. C-03 validates it again. */
export const CRITIC_OUTPUT_SCHEMA: JsonObject = Object.freeze({
  type: 'object',
  properties: {
    verdicts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          claimId: { type: 'string' },
          verdict: { type: 'string', enum: ['pass', 'reject'] },
          reasons: { type: 'array', items: { type: 'string', enum: [...SEMANTIC_REASONS] } },
        },
        required: ['claimId', 'verdict', 'reasons'],
        additionalProperties: false,
      },
    },
  },
  required: ['verdicts'],
  additionalProperties: false,
})
