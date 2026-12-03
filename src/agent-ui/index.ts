/**
 * Assisted-mode interface: the public surface.
 *
 * Import from here, not from the files behind it, with one exception:
 * App.tsx imports AssistPage from its own file. Going through this index
 * would put the reducer, and with it zod and the contracts, into the first
 * paint of the manual tool. See docs/AGENT_UI_DESIGN.md.
 */
export { AssistPage } from './AssistPage'
export { initialState, reduce, reduceAll } from './state'
export type {
  Desync,
  DesyncReason,
  EventOf,
  InvestigationState,
  PendingQuestion,
  Phase,
  PublishedResult,
  ToolOutcome,
  ToolStep,
} from './types'
