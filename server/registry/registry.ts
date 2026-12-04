/**
 * The agent tool registry (A-05).
 *
 * The only way a model's tool call becomes evidence. For every request it:
 *
 *   1. bounds and parses the request (`ToolCallRequest`, contract 0.2);
 *   2. checks it against the trusted case state: same session and
 *      investigation, a call id not used before, the tool permitted at this
 *      stage, the requested fiscal year, and for every parcel tool the parcel
 *      the homeowner confirmed;
 *   3. runs the tool's adapter, which reads every fact from trusted data (the
 *      verified local extract, the citywide records, the case state) and never
 *      from the request beyond the subject it names;
 *   4. builds the `ToolResult` envelope itself and validates it, together with
 *      every evidence item, against the contracts and the registry's own
 *      invariants (a lookup's status follows its outcome's conclusion; every
 *      id the result cites resolves);
 *   5. commits the evidence to the investigation's ledger, all of it or none.
 *
 * Anything that goes wrong after the envelope is known becomes a typed
 * failure result (`invalid-input`, `unavailable`, `execution-error`) carrying
 * a safe `ErrorCode` and nothing else: no stack, no message, no source text.
 * Before then there is no envelope to answer in, and the request is refused.
 */
import * as z from 'zod'
import {
  CONTRACT_VERSION,
  InvestigationId,
  LIMITS,
  SessionId,
  ToolCallId,
  ToolName,
  isSupportedContractVersion,
  safeParseContract,
  utf8ByteLength,
  type CaseState,
  type ErrorCode,
  type Evidence,
  type InvestigationStatus,
  type ToolCallRequest,
  type ToolResult,
} from '../../shared/contracts'
import { SourceFailure, trustedCitywide, type CitywideSource } from './citywide'
import { DatasetIntegrityError, onceDataset, type LocalDataset, type RegistryDatasetRef } from './dataset'
import { randomIds, type IdSource } from './ids'
import { deepFreeze, snapshot } from './immutable'
import { EvidenceLedger, type EvidenceView } from './ledger'
import { RETAINED_FOR, type Adapter, type AdapterOutput, type AdapterTable, type Retained, type RegistryOutcome, type ToolContext, type TrustedSubject } from './types'

/* ------------------------------------------------------------------ *
 * Stage rules
 * ------------------------------------------------------------------ */

/** What a tool is about, which decides what it needs from the case. */
export type ToolKind = 'lookup' | 'filing' | 'parcel' | 'document'

export const TOOL_KIND: Readonly<Record<ToolName, ToolKind>> = Object.freeze({
  lookupParcel: 'lookup',
  nextFilingDeadline: 'filing',
  valueBySales: 'parcel',
  assess: 'parcel',
  checkRecord: 'parcel',
  rankGrounds: 'parcel',
  exemptionLeads: 'parcel',
  atbEntryFee: 'parcel',
  appealTimeline: 'parcel',
  buildCaseSummary: 'document',
  buildEvidencePacket: 'document',
})

/**
 * The investigation statuses in which each kind of tool may run.
 *
 *   lookup    finding the parcel: before confirmation, and to re-read the confirmed one
 *   filing    the next deadline needs no parcel
 *   parcel    analysis runs only while investigating, which the schema allows
 *             only with a confirmed parcel
 *   document  as parcel; and never in a historical case (see below)
 *
 * Nothing runs while claims are being verified (the evidence set is fixed
 * then) or once the investigation has ended.
 */
export const PERMITTED_STATUSES: Readonly<Record<ToolKind, readonly InvestigationStatus[]>> = Object.freeze({
  lookup: ['collecting', 'awaiting-clarification', 'investigating'],
  filing: ['collecting', 'awaiting-clarification', 'investigating'],
  parcel: ['investigating'],
  document: ['investigating'],
})

/* ------------------------------------------------------------------ *
 * Options
 * ------------------------------------------------------------------ */

export interface RegistryOptions {
  /** Where evidence ids come from. Default: 96 random bits each. */
  ids?: IdSource
  /** The ledger to issue into. Default: a new one over `ids`. */
  ledger?: EvidenceLedger
  /** The verified local extract. Default: src/data, checked against its manifest, loaded once. */
  dataset?: () => Promise<LocalDataset>
  /** The citywide records. `null` switches the source off; lookups then record it as `not-searched: disabled`. */
  citywide: CitywideSource | null
  /** Bound on one citywide call. Default 20 s. */
  citywideTimeoutMs?: number
  /** Most tool calls one investigation may make. Default 60. */
  maxCallsPerInvestigation?: number
  /** The adapter for each tool. A tool with none answers `unavailable: not-implemented`. */
  adapters: AdapterTable
}

export interface ToolRegistry {
  /** The closed allowlist, in contract order. */
  readonly tools: readonly ToolName[]
  /** Validate, run and commit one tool call against the trusted case state. Never throws. */
  execute(request: unknown, caseState: CaseState): Promise<RegistryOutcome>
  /** The read-only trusted store for one investigation: what C-02 and C-03 read. */
  store(investigationId: CaseState['investigationId']): EvidenceView
}

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

/** Just enough of a request to answer it in its own envelope. */
const Envelope = z.object({
  toolCallId: ToolCallId,
  sessionId: SessionId,
  investigationId: InvestigationId,
  tool: z.string(),
})

const refused = (code: ErrorCode): RegistryOutcome => Object.freeze({ kind: 'refused', code, retryable: false })


/**
 * May a case read this dataset? A case with no dataset yet may read either kind. Once a case
 * rests on the local extract or on synthetic data it reads only that source at that version, and
 * synthetic data is never read for a case established on any real source (extract or citywide).
 */
function datasetFitsCase(established: CaseState['dataset'], loaded: RegistryDatasetRef): boolean {
  if (established === null) return true
  if (loaded.source === 'synthetic-fixture') return established.source === 'synthetic-fixture' && established.datasetVersion === loaded.datasetVersion
  if (established.source === 'synthetic-fixture') return false
  return established.source !== 'local-extract' || established.datasetVersion === loaded.datasetVersion
}

/** Does this item rest on a synthetic dataset, by the contract's own rules (provenance, or a lookup source)? */
function restsOnSynthetic(e: Evidence): boolean {
  const p = e.provenance as { dataset?: { source?: unknown } | null }
  if (p.dataset?.source === 'synthetic-fixture') return true
  if (e.type === 'parcel-lookup-outcome') {
    return (e.data.sources as readonly { dataset?: { source?: unknown } }[]).some((o) => o.dataset?.source === 'synthetic-fixture')
  }
  return false
}

const labelSynthetic = (e: Evidence): Evidence =>
  restsOnSynthetic(e) && !e.limitations.includes('synthetic-data') ? { ...e, limitations: [...e.limitations, 'synthetic-data'] } : e

/** A JSON copy, so nothing the adapter still holds can change what was checked. */
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

/** The error code for a request that failed its schema, by where it failed. */
function codeForIssue(path: string): ErrorCode {
  if (/^args\.(query\.)?parcelId$/.test(path)) return 'invalid-parcel-id'
  if (/^args\.fiscalYear$/.test(path)) return 'invalid-fiscal-year'
  return 'invalid-schema'
}

/** Ids a result cites, wherever it cites them. */
function citedIds(result: ToolResult['result']): string[] {
  const ids: string[] = []
  if ('evidenceIds' in result) ids.push(...result.evidenceIds)
  if (result.status === 'success') {
    if ('inputs' in result) ids.push(...result.inputs)
    if ('document' in result) ids.push(...result.document.evidenceIds)
  }
  return ids
}

/** Thrown when the registry's own checks reject what an adapter produced. Never shown to anyone. */
class RegistryInvariant extends Error {
  constructor(what: string) {
    super(`Registry invariant: ${what}`)
    this.name = 'RegistryInvariant'
  }
}

/** The pairing AGENT_TOOL_MAPPING.md fixes between a lookup's status and its outcome's conclusion. */
function checkLookupPairing(result: Extract<ToolResult, { tool: 'lookupParcel' }>['result'], batch: readonly Evidence[]): void {
  const outcomes = batch.filter((e) => e.type === 'parcel-lookup-outcome')
  if (result.status === 'invalid-input' || result.status === 'execution-error') return
  if (outcomes.length !== 1 && !(result.status === 'success' && result.match === 'candidates')) {
    throw new RegistryInvariant('a lookup by id issues exactly one outcome')
  }
  if (result.status === 'success' && result.match === 'candidates') {
    if (outcomes.length !== 0) throw new RegistryInvariant('a candidate list issues no outcome')
    return
  }
  const outcome = outcomes[0]
  if (outcome.type !== 'parcel-lookup-outcome') throw new RegistryInvariant('outcome type')
  const expected: Record<string, string> = {
    success: 'found',
    'not-found': 'absent-from-authoritative-source',
    'year-mismatch': 'requested-year-unavailable',
    unavailable: 'absence-not-established',
  }
  if (outcome.data.conclusion !== expected[result.status]) {
    throw new RegistryInvariant('a lookup status must follow its outcome conclusion')
  }
}

/* ------------------------------------------------------------------ *
 * The registry
 * ------------------------------------------------------------------ */

export function createToolRegistry(options: RegistryOptions): ToolRegistry {
  const ledger = options.ledger ?? new EvidenceLedger(options.ids ?? randomIds())
  const dataset = options.dataset ?? onceDataset()
  const timeoutMs = options.citywideTimeoutMs ?? 20_000
  const maxCalls = options.maxCallsPerInvestigation ?? 60
  const adapters = options.adapters

  /** Call ids seen per investigation, including refused and failed ones: an id is used once. */
  const seenCalls = new Map<string, Set<string>>()
  /** Subjects the registry itself established, per investigation, keyed by parcel and year. */
  const subjects = new Map<string, Map<string, TrustedSubject>>()
  /** What each issued item was computed from, per investigation, keyed by evidence id. Never replaced. */
  const retainedBy = new Map<string, Map<string, Retained>>()
  // Everything a citywide source returns is validated and snapshotted at this boundary.
  const citywide = options.citywide ? trustedCitywide(options.citywide) : null

  const subjectKey = (parcelId: string, fiscalYear: number) => `${parcelId}|${fiscalYear}`

  async function execute(raw: unknown, caseState: CaseState): Promise<RegistryOutcome> {
    // 1. Bound the input before reading it.
    let input: unknown = raw
    try {
      if (typeof raw === 'string') {
        if (raw.length > LIMITS.messageBytes || utf8ByteLength(raw) > LIMITS.messageBytes) return refused('payload-too-large')
        input = JSON.parse(raw)
      } else {
        const text = JSON.stringify(raw)
        if (text === undefined) return refused('invalid-schema')
        if (utf8ByteLength(text) > LIMITS.messageBytes) return refused('payload-too-large')
      }
    } catch {
      return refused(typeof raw === 'string' ? 'invalid-json' : 'invalid-schema')
    }

    // 2. The envelope: who is asking, for which tool. Without it there is no result to give.
    const envelope = Envelope.safeParse(input)
    if (!envelope.success) return refused('invalid-schema')
    const toolName = ToolName.safeParse(envelope.data.tool)
    if (!toolName.success) return refused('unknown-tool')
    const tool = toolName.data

    // 3. The trusted state must itself be well-formed, and the call must belong to it.
    const parsedState = safeParseContract('CaseState', caseState)
    if (!parsedState.ok) return refused('internal-error')
    const state = deepFreeze(copy(parsedState.value))
    if (envelope.data.sessionId !== state.sessionId || envelope.data.investigationId !== state.investigationId) {
      return refused('tool-not-permitted')
    }
    let seen = seenCalls.get(state.investigationId)
    if (!seen) seenCalls.set(state.investigationId, (seen = new Set()))
    if (seen.has(envelope.data.toolCallId)) return refused('tool-not-permitted')
    seen.add(envelope.data.toolCallId)

    const shell = {
      contractVersion: CONTRACT_VERSION,
      toolCallId: envelope.data.toolCallId,
      sessionId: state.sessionId,
      investigationId: state.investigationId,
      tool,
    }
    const fail = (result: ToolResult['result']): RegistryOutcome => {
      const parsed = safeParseContract('ToolResult', { ...shell, result })
      if (!parsed.ok) return refused('internal-error')
      return deepFreeze({ kind: 'result', result: parsed.value, issued: [] })
    }
    const invalid = (code: ErrorCode, field: string | null = null) => fail({ status: 'invalid-input', code, field })
    const execError = (code: ErrorCode, retryable = false) => fail({ status: 'execution-error', code, retryable })

    // 4. The request itself.
    if (!isSupportedContractVersion((input as { contractVersion?: unknown }).contractVersion)) {
      return invalid('unsupported-contract-version', 'contractVersion')
    }
    const parsedRequest = safeParseContract('ToolCallRequest', input)
    if (!parsedRequest.ok) {
      const path = parsedRequest.issues[0]?.path ?? ''
      return invalid(parsedRequest.code === 'invalid-schema' ? codeForIssue(path) : parsedRequest.code, path.slice(0, 100) || null)
    }
    const request = deepFreeze(copy(parsedRequest.value)) as ToolCallRequest

    // 5. Stage, fiscal year and parcel, against the case.
    const kind = TOOL_KIND[tool]
    if (!PERMITTED_STATUSES[kind].includes(state.status)) return invalid('tool-not-permitted')
    if ('fiscalYear' in request.args && request.args.fiscalYear !== state.requestedFiscalYear) {
      return invalid('fiscal-year-mismatch', 'args.fiscalYear')
    }
    if (kind === 'parcel' || kind === 'document') {
      if (!state.fiscalYearConfirmed) return invalid('tool-not-permitted')
      if (state.parcel.status !== 'confirmed') return invalid('parcel-not-confirmed', 'args.parcelId')
      if (!('parcelId' in request.args) || request.args.parcelId !== state.parcel.parcelId) return invalid('parcel-mismatch', 'args.parcelId')
    }
    if (kind === 'document' && state.analysisMode === 'historical') {
      // A packet or summary for a year whose deadline has passed would suggest filing for it.
      return invalid('tool-not-permitted')
    }
    if (request.tool === 'lookupParcel' && state.parcel.status === 'confirmed') {
      const q = request.args.query
      if (q.by !== 'parcel-id') return invalid('tool-not-permitted', 'args.query')
      if (q.parcelId !== state.parcel.parcelId) return invalid('parcel-mismatch', 'args.query.parcelId')
    }
    if (seen.size > maxCalls) return execError('rate-limited')

    // 6. Run the adapter.
    const adapter = adapters[tool] as Adapter | undefined
    if (!adapter) return fail({ status: 'unavailable', reason: 'not-implemented', retryable: false, evidenceIds: [] })

    const store = ledger.view(state.investigationId)
    const staging = ledger.stage(state.investigationId, request.toolCallId)
    const known = subjects.get(state.investigationId)
    const ctx: ToolContext = {
      request,
      state,
      asOf: state.asOf,
      store,
      staging,
      citywide,
      citywideSignal: () => AbortSignal.timeout(timeoutMs),
      async dataset() {
        const loaded = await dataset()
        if (!datasetFitsCase(state.dataset, loaded.ref)) {
          throw new DatasetIntegrityError('identity', 'the case was opened on another dataset, or another version of it')
        }
        return loaded
      },
      subject: (parcelId) => known?.get(subjectKey(parcelId, state.requestedFiscalYear)),
      retained: (evidenceId) => retainedBy.get(state.investigationId)?.get(evidenceId),
      base: (limitations) => ({
        evidenceId: staging.newId(),
        investigationId: state.investigationId,
        issuedOn: state.asOf,
        limitations: [...limitations],
      }),
      parcelScope: (parcelId) => ({ kind: 'parcel', parcelId: parcelId as never, fiscalYear: state.requestedFiscalYear }),
    }

    let output: AdapterOutput
    try {
      output = await adapter(ctx as never)
    } catch (error) {
      ledger.abandon(staging)
      if (error instanceof DatasetIntegrityError) return execError('source-unavailable')
      if (error instanceof SourceFailure) {
        return execError(error.reason === 'rate-limited' ? 'rate-limited' : error.reason === 'timeout' ? 'timeout' : 'source-unavailable', true)
      }
      return execError('internal-error')
    }

    // 7. Check the result and the evidence together, then commit both or neither.
    try {
      // Synthetic data says so: label every item resting on a synthetic dataset, in the batch and in the
      // result alike, before anything is validated, so the two stay identical.
      const batch = (copy(output.evidence) as Evidence[]).map(labelSynthetic)
      const carried = copy(output.result) as { status: string; evidence?: Evidence[] }
      if (carried.status === 'success' && Array.isArray(carried.evidence)) carried.evidence = carried.evidence.map(labelSynthetic)
      const parsed = safeParseContract('ToolResult', { ...shell, result: carried })
      if (!parsed.ok) throw new RegistryInvariant('the result does not parse')
      const result = parsed.value
      const text = JSON.stringify(result)
      if (utf8ByteLength(text) > LIMITS.messageBytes) throw new RegistryInvariant('the result is too large')

      // Evidence the result carries must be exactly the evidence being issued, unchanged.
      const byId = new Map(batch.map((e) => [e.evidenceId as string, e]))
      if (result.result.status === 'success' && 'evidence' in result.result) {
        for (const e of result.result.evidence) {
          const issued = byId.get(e.evidenceId)
          if (!issued || JSON.stringify(issued) !== JSON.stringify(e)) throw new RegistryInvariant('carried evidence is not the evidence issued')
        }
      }
      // Failure citations must point at what this call issued; selections at what was issued before.
      const references = new Set(output.references ?? [])
      for (const id of citedIds(result.result)) {
        if (!byId.has(id) && !references.has(id)) throw new RegistryInvariant('a cited id is neither issued nor referenced')
      }
      if (result.tool === 'lookupParcel') checkLookupPairing(result.result, batch)

      // Snapshot what is to be kept before committing, so nothing the adapter or a
      // source still holds can change it afterwards. Each retained snapshot must be
      // bound to an item of its own type in this batch, and is never replaced.
      const remembered = (output.remember ?? []).map((subject) => snapshot(subject))
      const retained = (output.retain ?? []).map(({ evidenceId, value }) => {
        if (byId.get(evidenceId)?.type !== RETAINED_FOR[value.kind]) throw new RegistryInvariant('a retained snapshot is not bound to an item of its type')
        return [evidenceId, snapshot(value)] as const
      })

      const issued = ledger.commit(staging, batch, [...references])

      for (const subject of remembered) {
        let map = subjects.get(state.investigationId)
        if (!map) subjects.set(state.investigationId, (map = new Map()))
        map.set(subjectKey(subject.property.pid, subject.property.fy), subject)
      }
      for (const [evidenceId, value] of retained) {
        let map = retainedBy.get(state.investigationId)
        if (!map) retainedBy.set(state.investigationId, (map = new Map()))
        map.set(evidenceId, value)
      }
      return deepFreeze({ kind: 'result', result, issued })
    } catch {
      // A LedgerError or a RegistryInvariant: the adapter produced something the registry will not issue.
      if (!staging.spent) ledger.abandon(staging)
      return execError('internal-error')
    }
  }

  return Object.freeze({
    tools: Object.freeze([...ToolName.options]),
    execute: (request: unknown, caseState: CaseState) =>
      execute(request, caseState).catch(() => refused('internal-error')),
    store: (investigationId: CaseState['investigationId']) => ledger.view(investigationId),
  })
}
