/**
 * The demonstration registry: the actual A-05 registry and adapters, reading the
 * synthetic dataset, with the citywide source switched off.
 *
 * It exists only when asked for by name (`mode: 'synthetic-demo'`). Only the explicit local
 * bootstrap selects it: the default registry still reads the verified local extract,
 * and the browser never imports anything under server/.
 */
import { createDonnaRegistry, type EvidenceLedger, type IdSource, type ToolRegistry } from '../registry'
import { syntheticDemoDataset } from './dataset'

export interface DemoRegistryOptions {
  /** Required, and must be exactly 'synthetic-demo'. */
  mode: 'synthetic-demo'
  ids?: IdSource
  ledger?: EvidenceLedger
}

export class DemoModeRequired extends Error {
  constructor() {
    super('The synthetic demonstration registry requires mode "synthetic-demo".')
    this.name = 'DemoModeRequired'
  }
}

export function createDemoRegistry(options: DemoRegistryOptions): ToolRegistry {
  if (options?.mode !== 'synthetic-demo') throw new DemoModeRequired()
  const dataset = syntheticDemoDataset()
  if (dataset.ref.source !== 'synthetic-fixture') throw new DemoModeRequired()
  return createDonnaRegistry({
    ...(options.ids ? { ids: options.ids } : {}),
    ...(options.ledger ? { ledger: options.ledger } : {}),
    dataset: async () => dataset,
    // Never the city's records: a demonstration id must not be looked up anywhere real.
    citywide: null,
  })
}
