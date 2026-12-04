/**
 * One renderer per claim type. The table is a mapped type over the
 * contract's ClaimType, so a claim type added to the contract without a
 * renderer here fails to compile: there is no default branch to fall into.
 */
import type { ComponentType } from 'react'
import type { ClaimType } from '../../../shared/contracts'
import type { ClaimProps } from './context'
import { AppealFee, AppealTimelineView, FilingDeadlineView } from './deadlines'
import {
  ExemptionLead,
  HomeownerStatementView,
  InsufficientEvidence,
  LegalFact,
  ParcelLookupOutcome,
  RecordDiscrepancy,
} from './record'
import {
  AssessedValue,
  AssessmentPosition,
  ComparableCount,
  DifferenceAboveRange,
  EstimatedRange,
  RecordedAttribute,
} from './values'

export type ClaimRenderers = { readonly [T in ClaimType]: ComponentType<ClaimProps<T>> }

export const CLAIM_RENDERERS: ClaimRenderers = {
  'assessed-value': AssessedValue,
  'estimated-value-range': EstimatedRange,
  'recorded-attribute': RecordedAttribute,
  'comparable-count': ComparableCount,
  'assessment-position': AssessmentPosition,
  'difference-above-range': DifferenceAboveRange,
  'record-discrepancy': RecordDiscrepancy,
  'exemption-lead': ExemptionLead,
  'filing-deadline': FilingDeadlineView,
  'appeal-timeline': AppealTimelineView,
  'appeal-fee': AppealFee,
  'legal-fact': LegalFact,
  'homeowner-statement': HomeownerStatementView,
  'insufficient-evidence': InsufficientEvidence,
  'parcel-lookup-outcome': ParcelLookupOutcome,
}
