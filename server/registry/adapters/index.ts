/**
 * Every tool's adapter, and the registry Donna runs with them.
 */
import { createToolRegistry, type RegistryOptions, type ToolRegistry } from '../registry'
import type { AdapterTable } from '../types'
import { assess, atbEntryFee, checkRecord, exemptionLeads, rankGrounds, valueBySales } from './analysis'
import { appealTimeline, nextFilingDeadline } from './deadlines'
import { buildCaseSummary, buildEvidencePacket } from './documents'
import { lookupParcel } from './lookup'

export const ADAPTERS: AdapterTable = Object.freeze({
  lookupParcel,
  valueBySales,
  assess,
  checkRecord,
  rankGrounds,
  exemptionLeads,
  atbEntryFee,
  nextFilingDeadline,
  appealTimeline,
  buildCaseSummary,
  buildEvidencePacket,
})

/** The registry with Donna's adapters. `citywide` is required: pass `ckanCitywideSource()` or `null` to switch it off. */
export function createDonnaRegistry(options: Omit<RegistryOptions, 'adapters'> & { adapters?: AdapterTable }): ToolRegistry {
  return createToolRegistry({ ...options, adapters: { ...ADAPTERS, ...options.adapters } })
}
