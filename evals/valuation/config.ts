import * as z from 'zod'
import type { BenchmarkConfig, Phase } from './types'
const years = z.array(z.int().min(1901).max(2099)).min(1).refine(a => new Set(a).size === a.length, 'duplicate years')
const Config = z.strictObject({
  version: z.literal(1), remodelSensitivity: z.boolean().default(false), developmentYears: years, assessmentYears: years,
  propertyClasses: z.array(z.string().regex(/^[A-Z0-9]+$/)).min(1).refine(a => new Set(a).size === a.length, 'duplicate classes'),
  bootstrap: z.strictObject({ repetitions: z.int().min(0).max(10000), seed: z.int().min(0).max(0xffffffff) }),
}).refine(c => Math.max(...c.developmentYears) < Math.min(...c.assessmentYears), 'all development years must precede assessment years')
export function parseConfig(input: unknown): BenchmarkConfig {
  const c = Config.parse(input)
  return { ...c, developmentYears: [...c.developmentYears].sort(), assessmentYears: [...c.assessmentYears].sort(), propertyClasses: [...c.propertyClasses].sort() }
}
export function phaseYears(c: BenchmarkConfig, phase: Phase): number[] {
  if (phase !== 'development' && phase !== 'assessment') throw new Error('Invalid phase')
  return phase === 'development' ? c.developmentYears : c.assessmentYears
}
