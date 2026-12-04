import { methods as candidates } from './candidates'
import { remodelSensitivityMethods } from '../../sensitivity'

const baseline = candidates[0]
// Selected baseline, predeclared exploratory challenger, and selected-method sensitivity.
// Do not test rejected challengers' masked variants after the failed selection gates.
export const methods = [
  ...candidates.filter(method => ['production-auto', 'area-pool-20pct'].includes(method.id)),
  ...remodelSensitivityMethods([baseline]).slice(1),
]
