import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import golden from '../../evals/golden/cases.v0.json'
import { loadLocal } from '../../src/data'
import { DatasetIntegrityError, fileReader, loadLocalDataset, onceDataset, recomputeIdentity, type PayloadReader } from './dataset'

type Name = Parameters<PayloadReader['read']>[0]
const real = fileReader()
const text = async (name: Name) => new TextDecoder().decode(await real.read(name))
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const bytes = (s: string) => new TextEncoder().encode(s)

/** A reader over the real files with some replaced. */
function tampered(replace: Partial<Record<Name, string>>): PayloadReader {
  return { read: async (name) => (replace[name] !== undefined ? bytes(replace[name]!) : real.read(name)) }
}

/** Re-seal a manifest over replaced artifacts, so only the deeper checks can catch the change. */
async function resealed(replace: Partial<Record<'parcels.json' | 'sales.json' | 'details.json', string>>, patch: (m: Record<string, any>) => void = () => {}) {
  const manifest = JSON.parse(await text('manifest.json'))
  for (const [name, body] of Object.entries(replace)) {
    const entry = manifest.artifacts.find((a: { name: string }) => a.name === name)
    entry.sha256 = sha(body!)
    entry.bytes = Buffer.byteLength(body!)
  }
  patch(manifest)
  const identity = recomputeIdentity(manifest)
  manifest.identity.datasetSha256 = identity.datasetSha256
  manifest.identity.artifactSetSha256 = identity.artifactSetSha256
  manifest.datasetVersion = identity.datasetVersion
  return tampered({ ...replace, 'manifest.json': JSON.stringify(manifest) })
}

async function codeOf(reader: PayloadReader): Promise<string> {
  try {
    await loadLocalDataset(reader)
    return 'loaded'
  } catch (error) {
    return error instanceof DatasetIntegrityError ? error.code : `unexpected: ${String(error)}`
  }
}

describe('local dataset loader', () => {
  it('verifies the committed extract and names it as the golden cases and the manifest do', async () => {
    const dataset = await loadLocalDataset()
    expect(dataset.ref).toEqual(golden.dataset)
    expect(dataset.ref.datasetVersion).toBe('local-extract.fy2026.r1.4645d8d14a68')
    expect(dataset.records.length).toBe(4284)
    expect([...dataset.salesByPid.values()].reduce((n, l) => n + l.length, 0)).toBe(5338)
    expect(dataset.detail('2201042000')?.h[0]).toEqual([2026, dataset.byPid.get('2201042000')!.tv])
    expect(dataset.detail('0303456000')).toBeNull()
  })

  it('builds the same records the browser builds', async () => {
    const [dataset, local] = await Promise.all([loadLocalDataset(), loadLocal()])
    expect(dataset.records).toEqual(local.records)
  })

  it('ships no owner names', async () => {
    const dataset = await loadLocalDataset()
    for (const record of dataset.records.slice(0, 50)) {
      expect(Object.keys(record).some((k) => /owner|name/i.test(k) && k !== 'ownerOcc')).toBe(false)
    }
  })

  it('refuses a payload whose bytes differ from the manifest', async () => {
    const parcels = await text('parcels.json')
    expect(await codeOf(tampered({ 'parcels.json': parcels.replace('"tv":2360500', '"tv":2360501') }))).toBe('artifact-digest')
  })

  it('refuses a manifest whose version does not follow from its artifacts', async () => {
    const manifest = JSON.parse(await text('manifest.json'))
    manifest.datasetVersion = 'local-extract.fy2026.r1.000000000000'
    expect(await codeOf(tampered({ 'manifest.json': JSON.stringify(manifest) }))).toBe('identity')
  })

  it('refuses a manifest that lists an artifact twice or misses one', async () => {
    const manifest = JSON.parse(await text('manifest.json'))
    manifest.artifacts = manifest.artifacts.slice(0, 2)
    expect(await codeOf(tampered({ 'manifest.json': JSON.stringify(manifest) }))).toBe('artifact-list')
  })

  it('refuses a column the extract never ships, such as an owner name, even under a consistent manifest', async () => {
    const parcels = JSON.parse(await text('parcels.json'))
    parcels.parcels[0].owner = 'A PERSON'
    expect(await codeOf(await resealed({ 'parcels.json': JSON.stringify(parcels) }))).toBe('payload-shape')
  })

  it('refuses payloads for another fiscal year than the manifest covers', async () => {
    const sales = JSON.parse(await text('sales.json'))
    sales.fy = 2025
    expect(await codeOf(await resealed({ 'sales.json': JSON.stringify(sales) }))).toBe('coverage')
  })

  it('refuses a record count that disagrees with the manifest', async () => {
    expect(
      await codeOf(
        await resealed({}, (m) => {
          m.artifacts[0].records += 1
        }),
      ),
    ).toBe('record-count')
  })

  it('refuses when a file cannot be read', async () => {
    expect(await codeOf({ read: async () => Promise.reject(new Error('ENOENT')) })).toBe('unreadable')
  })

  it('loads once, and tries again after a failure', async () => {
    let calls = 0
    const load = onceDataset(async () => {
      calls++
      if (calls === 1) throw new DatasetIntegrityError('unreadable', 'first')
      return loadLocalDataset()
    })
    await expect(load()).rejects.toBeInstanceOf(DatasetIntegrityError)
    const a = await load()
    const b = await load()
    expect(a).toBe(b)
    expect(calls).toBe(2)
  })
})


describe('sales integrity at the trusted payload boundary', () => {
  it.each(['2024-02-30', '2023-02-29', '2024-01-01T00:00:00Z'])('refuses impossible or non-day sale date %s even when resealed', async date => {
    const sales = JSON.parse(await text('sales.json'))
    sales.sales[0].d = date
    expect(await codeOf(await resealed({ 'sales.json': JSON.stringify(sales) }))).toBe('payload-shape')
  })
  it.each([0, -1, 123.5, Number.MAX_SAFE_INTEGER + 1])('refuses unusable sale price %s even when resealed', async price => {
    const sales = JSON.parse(await text('sales.json'))
    sales.sales[0].v = price
    expect(await codeOf(await resealed({ 'sales.json': JSON.stringify(sales) }))).toBe('payload-shape')
  })
})
