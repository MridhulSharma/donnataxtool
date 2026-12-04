import { methods as candidates } from './candidates'

// No candidate survived the predeclared development gates.
export const methods = candidates.filter(method => method.id === 'production-auto')
