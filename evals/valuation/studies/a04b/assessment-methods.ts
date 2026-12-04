import { methods as candidates } from './candidates'

// Selected production method plus the predeclared coverage-retaining challenger.
// Challenger remains exploratory; it is not a selected production change.
export const methods = candidates.filter(method =>
  ['production-auto', 'area-pool-20pct'].includes(method.id))
