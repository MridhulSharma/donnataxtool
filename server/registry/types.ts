/**
 * Types shared by the registry and its tool adapters.
 */
import type {
  CaseState,
  DatasetRef,
  ErrorCode,
  Evidence,
  EvidenceScope,
  Limitation,
  ToolCallRequest,
  ToolName,
  ToolResult,
} from '../../shared/contracts'
import type { AssessmentResource, CitywideSource } from './citywide'
import type { LocalDataset } from './dataset'
import type { EvidenceView, Staging } from './ledger'
import type { Property } from '../../src/lib/types'
import type { AssessmentResult } from '../../src/lib/assess'
import type { ValuationResult } from '../../src/lib/valuation'

/** The request for one tool, narrowed. */
export type RequestFor<T extends ToolName> = Extract<ToolCallRequest, { tool: T }>
/** The `result` member of one tool's ToolResult. */
export type ResultFor<T extends ToolName> = Extract<ToolResult, { tool: T }>['result']

/**
 * A parcel record the registry obtained itself, from the local extract or the
 * citywide records, for one parcel and fiscal year in one investigation. Kept
 * so later tools read the same record the homeowner confirmed, and never a
 * record a model supplied.
 */
export interface TrustedSubject {
  readonly property: Property
  readonly dataset: DatasetRef
  readonly coverage: 'local-detail' | 'citywide-assessment'
  /** The citywide table the record came from, when it came from one. */
  readonly resource: AssessmentResource | null
}

/** The trusted case every adapter works within, whatever the tool. */
export interface CaseContext {
  /** The validated, frozen case state. */
  readonly state: CaseState
  /** The case's asOf: every item is issued on it, every deadline reckoned from it. */
  readonly asOf: CaseState['asOf']
  /** This investigation's evidence, read-only. */
  readonly store: EvidenceView
  readonly staging: Staging
  /** The verified local extract. Throws DatasetIntegrityError if it fails its checks. */
  dataset(): Promise<LocalDataset>
  /** The citywide source, or null when it is switched off. */
  readonly citywide: CitywideSource | null
  /** A fresh signal bounding one citywide call. */
  citywideSignal(): AbortSignal
  /** The subject the latest lookup of this parcel, in this investigation, established. */
  subject(parcelId: string): TrustedSubject | undefined
  /** What an issued item was computed from, frozen when it was issued (see `Retained`). */
  retained(evidenceId: string): Retained | undefined
  /** The fields every evidence item shares, with a newly minted id. */
  base(limitations: readonly Limitation[]): { evidenceId: Evidence['evidenceId']; investigationId: CaseState['investigationId']; issuedOn: CaseState['asOf']; limitations: Limitation[] }
  /** The parcel scope of the request's own parcel and year. */
  parcelScope(parcelId: string): Extract<EvidenceScope, { kind: 'parcel' }>
}

/** What every adapter is given. Everything here is trusted; nothing comes from the model except `request.args`. */
export interface ToolContext<T extends ToolName = ToolName> extends CaseContext {
  readonly request: RequestFor<T>
}

/** What an adapter returns. The registry builds the envelope, checks everything, and commits. */
export interface AdapterOutput<T extends ToolName = ToolName> {
  readonly result: ResultFor<T>
  /** Every item to issue, including any the result cites without carrying (statements a ranking read). */
  readonly evidence: readonly Evidence[]
  /** Ids the result cites that were issued earlier (a document's selected evidence). */
  readonly references?: readonly string[]
  /** Subjects to remember once the batch is committed. */
  readonly remember?: readonly TrustedSubject[]
  /** What each issued item was computed from, kept with it once the batch is committed. */
  readonly retain?: readonly { readonly evidenceId: string; readonly value: Retained }[]
}

/**
 * The inputs an issued item was computed from, snapshotted and frozen at
 * issuance and bound to that item's id. A document is written from these, so
 * it says what the evidence it cites says, even after a later lookup has
 * established newer data for the same parcel.
 *
 *   subject    ↔ a property-record
 *   valuation  ↔ a sales-valuation, with the subject it valued
 *   equity     ↔ an equity-comparison, with the subject it compared
 */
export type Retained =
  | { readonly kind: 'subject'; readonly subject: TrustedSubject }
  | { readonly kind: 'valuation'; readonly subject: TrustedSubject; readonly result: ValuationResult }
  | { readonly kind: 'equity'; readonly subject: TrustedSubject; readonly result: AssessmentResult }

/** The evidence type each kind of retained snapshot is bound to. */
export const RETAINED_FOR = Object.freeze({ subject: 'property-record', valuation: 'sales-valuation', equity: 'equity-comparison' } as const)

export type Adapter<T extends ToolName = ToolName> = (ctx: ToolContext<T>) => Promise<AdapterOutput<T>>
export type AdapterTable = { readonly [T in ToolName]?: Adapter<T> }

/** The registry's answer to one request. */
export type RegistryOutcome =
  /** A ToolResult that parsed, with exactly the evidence committed for it. */
  | { readonly kind: 'result'; readonly result: ToolResult; readonly issued: readonly Evidence[] }
  /**
   * No ToolResult can be built: the envelope does not parse, the tool is not on
   * the allowlist, the call belongs to another session or investigation, or the
   * call id was used before. Nothing is issued.
   */
  | { readonly kind: 'refused'; readonly code: ErrorCode; readonly retryable: false }
