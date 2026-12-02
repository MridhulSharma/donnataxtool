/**
 * The shared code is compiled and tested as part of the project, not beside it.
 * `npm run build` runs `tsc -b`, which follows tsconfig.json's references.
 */
import { describe, expect, it } from 'vitest'
import pkg from '../../package.json'
import root from '../../tsconfig.json'
import shared from '../../tsconfig.shared.json'
import sharedTests from '../../tsconfig.shared-tests.json'
// Read as text: vitest.config.ts is not type-checked by the project, and importing it would make it so.
import vitestConfigSource from '../../vitest.config.ts?raw'
import * as contracts from '../contracts'

describe('project configuration', () => {
  it('tsc -b reaches the contracts and their tests', () => {
    const paths = root.references.map((r) => r.path)
    expect(paths).toContain('./tsconfig.shared.json')
    expect(paths).toContain('./tsconfig.shared-tests.json')
    expect(shared.include).toEqual(['shared/contracts', 'shared/fixtures'])
    expect(sharedTests.include).toEqual(['shared/tests'])
  })

  it('compiles the contracts with no DOM and no Node types, so they run in both', () => {
    expect(shared.compilerOptions.lib).toEqual(['ES2023'])
    expect(shared.compilerOptions.types).toEqual([])
    expect(shared.compilerOptions.strict).toBe(true)
  })

  it('vitest discovers the shared tests', () => {
    expect(vitestConfigSource).toContain("'shared/**/*.test.ts'")
  })

  it('pins the one runtime dependency the contracts add', () => {
    expect(pkg.dependencies.zod).toMatch(/^\d+\.\d+\.\d+$/)
  })

  it('exports the public API a teammate imports', () => {
    for (const name of [
      'safeParseContract',
      'parseContractJson',
      'CONTRACT_SCHEMAS',
      'CONTRACT_VERSION',
      'CaseState',
      'Evidence',
      'Claim',
      'ToolCallRequest',
      'ToolResult',
      'VerificationResult',
      'AgentEvent',
      'AgentEventStream',
      'ClientRequest',
      'ApiErrorResponse',
      'ParcelId',
      'CalendarDate',
      'FiscalYear',
    ]) {
      expect(contracts, name).toHaveProperty(name)
    }
  })
})
