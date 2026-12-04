/**
 * The registry, the document builders included, must load and run in plain
 * Node, outside Vite, where `import.meta.env` does not exist. packet.ts used
 * to read it at module load (docs/AGENT_TOOL_MAPPING.md, "Runtime note").
 *
 * The registry is bundled with esbuild (which, unlike Vite, leaves
 * `import.meta.env` alone) and driven in a child process: a lookup, a
 * confirmation, an equity comparison and an evidence packet, in Tokyo time.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../../', import.meta.url))
const out = `${root}node_modules/.tmp/registry-standalone/`

const DRIVER = `
import { createDonnaRegistry, onceDataset, loadLocalDataset, fileReader, sequentialIds } from './registry.mjs'

if (typeof import.meta.env !== 'undefined') throw new Error('this check needs a runtime without import.meta.env')

const property = (pid, patch = {}) => ({ pid, addr: '12 SAMPLE ST, CHARLESTOWN', zip: '02129', la: 1600, areaSrc: 'living', yr: 1910, lv: 300000, bv: 340000, tv: 702000, gt: 8700, ex: 1, lu: 'R1', luDesc: 'SINGLE FAM DWELLING', fy: 2027, src: 'live', lot: null, cond: null, remodel: null, beds: 3, baths: 1.5, units: 1, lat: null, lon: null, ownerOcc: null, ...patch })
const resource = { resourceId: 'fy2027a0-0000-4000-8000-000000000002', fiscalYear: 2027 }
const citywide = {
  resources: async () => [resource],
  byParcelId: async (_r, pid) => (pid === '0303456000' ? { status: 'found', property: property(pid) } : { status: 'absent' }),
  search: async () => ({ properties: [], complete: true }),
  cohort: async () => ({ pool: Array.from({ length: 12 }, (_, i) => property('03034570' + String(i).padStart(2, '0'), { tv: 560000 + i * 6000 })), scope: 'same-land-use', complete: true }),
}
const registry = createDonnaRegistry({ ids: sequentialIds('sa'), citywide, dataset: onceDataset(() => loadLocalDataset(fileReader(process.argv[2]))) })
let n = 0
const state = (patch) => ({ contractVersion: '0.2', sessionId: 'ses_standalone1', investigationId: 'inv_standalone1', requestedFiscalYear: 2027, fiscalYearConfirmed: true, parcel: { status: 'none' }, analysisMode: 'current-year', asOf: '2027-01-05', dataset: null, homeownerStatements: [], unresolvedQuestions: [], status: 'collecting', ...patch })
const run = (tool, args, s) => registry.execute({ contractVersion: '0.2', toolCallId: 'call_standalone' + ++n, sessionId: 'ses_standalone1', investigationId: 'inv_standalone1', tool, args }, s)

const looked = await run('lookupParcel', { fiscalYear: 2027, query: { by: 'parcel-id', parcelId: '0303456000' } }, state({}))
const record = looked.issued.find((e) => e.type === 'property-record')
const confirmed = state({ status: 'investigating', parcel: { status: 'confirmed', parcelId: '0303456000', confirmedOn: '2027-01-05' }, dataset: record.provenance.dataset })
const equity = await run('assess', { parcelId: '0303456000', fiscalYear: 2027 }, confirmed)
const packet = await run('buildEvidencePacket', { parcelId: '0303456000', fiscalYear: 2027, evidenceIds: [record.evidenceId, equity.result.result.evidence[0].evidenceId] }, confirmed)
const local = await run('lookupParcel', { fiscalYear: 2027, query: { by: 'parcel-id', parcelId: '2201042000' } }, state({}))
const deadline = await run('nextFilingDeadline', {}, confirmed)
console.log(JSON.stringify({
  lookup: looked.result.result.status,
  equity: equity.result.result.status,
  packet: packet.result.result.status,
  packetKind: packet.result.result.document?.kind,
  packetMentionsYear: packet.result.result.document?.text.includes('FY2027'),
  localForFY2027: local.result.result.status,
  deadline: deadline.result.result.evidence[0].data.deadline,
}))
`

describe('outside Vite', () => {
  it('the registry and the document builders load and run in plain Node', async () => {
    mkdirSync(out, { recursive: true })
    await build({
      entryPoints: [`${root}server/registry/index.ts`],
      outfile: `${out}registry.mjs`,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      packages: 'external',
      logLevel: 'silent',
    })
    writeFileSync(`${out}driver.mjs`, DRIVER)
    const child = spawnSync(process.execPath, [`${out}driver.mjs`, `${root}src/data/`], { cwd: root, encoding: 'utf8', env: { ...process.env, TZ: 'Asia/Tokyo' }, timeout: 60_000 })
    expect(child.stderr).toBe('')
    expect(child.status).toBe(0)
    expect(JSON.parse(child.stdout)).toEqual({
      lookup: 'success',
      equity: 'success',
      packet: 'success',
      packetKind: 'evidence-packet',
      packetMentionsYear: true,
      // The city publishes FY2027 and the parcel is not in it: absent from the authoritative source.
      localForFY2027: 'not-found',
      deadline: '2027-02-01',
    })
  }, 90_000)
})
