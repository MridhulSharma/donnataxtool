/**
 * The version of the agent wire contracts.
 *
 * Policy (see docs/AGENT_CONTRACTS.md, "Versioning"):
 *
 *   - Every top-level wire message carries `contractVersion`.
 *   - A receiver accepts only the versions listed in SUPPORTED_CONTRACT_VERSIONS
 *     and rejects anything else with `unsupported-contract-version`. Nothing is
 *     accepted "on a best effort", because a field that changed meaning is worse
 *     than a message that is refused.
 *   - While the major version is 0, any change to a wire shape, a closed
 *     enumeration or a cross-field invariant bumps the minor version.
 *   - From 1.0, removing or re-meaning anything bumps the major version;
 *     adding an optional field or a new enumeration member bumps the minor.
 */
import * as z from 'zod'

/**
 * 0.2: the audited draft 0.1 was corrected before publication (outcome
 * evidence, publication binding, semantic coverage). 0.1 was never published
 * or consumed, so it is not supported; nothing needs a compatibility path.
 */
export const CONTRACT_VERSION = '0.2' as const

/** Every version this build will accept. Older ones are listed only while still served. */
export const SUPPORTED_CONTRACT_VERSIONS: readonly string[] = [CONTRACT_VERSION]

export const ContractVersion = z.literal(CONTRACT_VERSION)
export type ContractVersion = z.infer<typeof ContractVersion>

export function isSupportedContractVersion(value: unknown): value is ContractVersion {
  return typeof value === 'string' && SUPPORTED_CONTRACT_VERSIONS.includes(value)
}
