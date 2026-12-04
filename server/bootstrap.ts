/** Local-only, explicit synthetic demo composition. No network transport is selected here. */
import { randomBytes } from 'node:crypto'
import { createDemoRegistry } from './demo'
import { createProviderFactory, budgetFromConfig, type ProviderConfig, type MessagesTransport } from './provider'
import { createInvestigationHandler, type InvestigationOptions } from './investigation'
import { createPublicationCoordinator } from './publication'
import { startAgentServer } from './http'

export interface DemoApplicationOptions {
  mode: 'synthetic-demo'
  config: ProviderConfig
  /** Required application-owned transport: tests and the local command use offline mocks. */
  transport: MessagesTransport
  generationInstructions?: string
  investigation?: InvestigationOptions
}

export function createDemoApplication(options: DemoApplicationOptions) {
  if (process.env.NODE_ENV === 'production' || options.mode !== 'synthetic-demo') throw new Error('Local synthetic demo mode required')
  const registry = createDemoRegistry({ mode: options.mode })
  const providers = createProviderFactory({ config: options.config, transport: options.transport, generationInstructions: options.generationInstructions })
  const histories = new Map<string, ReturnType<typeof createPublicationCoordinator>['history']>()
  const clock = options.investigation?.now ?? (() => new Date())
  const handler = createInvestigationHandler({ registry, providers, budget: budgetFromConfig(options.config), mode: options.mode,
    publication: ({ investigationId, store }) => {
      const coordinator = createPublicationCoordinator({ investigationId, store, mode: 'synthetic-test',
        verifier: { newVerificationId: () => `ver_${randomBytes(16).toString('hex')}`, now: () => clock().toISOString() },
        // A-07 supplies CURRENT budgeted controls on every verification. No stale request signal.
        critic: { provider: { version: 'unconfigured', review: async () => { throw new Error('Current critic controls required') } } },
      })
      histories.set(investigationId, coordinator.history)
      return coordinator
    },
  }, options.investigation)
  return Object.freeze({
    handler, registry, providers,
    /** Application-only immutable diagnostic snapshot; no verify/register/commit handle escapes. */
    publicationHistory: (investigationId: string) => histories.get(investigationId)?.(),
    start: (port = 5174) => startAgentServer({ handler, host: '127.0.0.1', port }),
  })
}
