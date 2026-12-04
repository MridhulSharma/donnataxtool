/**
 * CLI entry for the integrated offline runtime (see integrated.ts):
 *
 *   npm run eval:agent -- --agent evals/harness/integrated-agent.ts --cases evals/harness/integrated-cases.json
 *
 * Only the external Messages transport is a mock. Against the 16 golden cases (FY2026, real parcels) it is expected to
 * fail: the demo runtime holds only the fictional FY2027 dataset. That is reported as it is, never relabelled.
 */
import { createIntegratedAgent } from './integrated'

export default createIntegratedAgent()
