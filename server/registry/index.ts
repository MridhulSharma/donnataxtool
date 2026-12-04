/**
 * The agent tool registry (A-05): validated tool calls in, trusted evidence out.
 * See docs/AGENT_REGISTRY.md.
 */
export { createToolRegistry, PERMITTED_STATUSES, TOOL_KIND, type RegistryOptions, type ToolKind, type ToolRegistry } from './registry'
export { EvidenceLedger, EvidenceView, LedgerError, Staging, type LedgerRefusal } from './ledger'
export { randomIds, sequentialIds, type IdSource } from './ids'
export {
  DatasetIntegrityError,
  fileReader,
  loadLocalDataset,
  onceDataset,
  recomputeIdentity,
  type IntegrityCode,
  type LocalDataset,
  type LocalDatasetRef,
  type PayloadReader,
} from './dataset'
export { SourceFailure, ckanCitywideSource, classifyFailure, type CitywideSource, type SourceFailureReason } from './citywide'
export type { Adapter, AdapterOutput, AdapterTable, RegistryOutcome, ToolContext, TrustedSubject } from './types'
export { ADAPTERS, createDonnaRegistry } from './adapters'
