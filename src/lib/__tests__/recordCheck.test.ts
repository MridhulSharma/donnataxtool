/**
 * The permit checks after permit description text was removed from the
 * dataset (A-02, D-04): they still fire on the structured facts, and the
 * wording no longer depends on free text.
 */
import { describe, expect, it } from 'vitest'
import { checkRecord } from '../recordCheck'
import type { ParcelDetail, Property } from '../types'

const subject: Property = {
  pid: '9900000001',
  addr: '1 EXAMPLE ST, ALLSTON',
  zip: '02134',
  la: 1500,
  areaSrc: 'living',
  yr: 1920,
  lv: 300_000,
  bv: 400_000,
  tv: 700_000,
  gt: 7000,
  ex: 1,
  lu: 'R1',
  luDesc: 'Single family',
  fy: 2026,
  src: 'local',
  lot: 4000,
  cond: 'A',
  remodel: null,
  beds: 3,
  baths: 1.5,
  units: 1,
  lat: 42.35,
  lon: -71.13,
  ownerOcc: 1,
}

const detail = (permit: ParcelDetail['pm'][number]): ParcelDetail => ({
  h: [[2026, 700_000]],
  pm: [permit],
})

describe('permit checks on structured permit fields', () => {
  it('flags large permitted work not reflected as a remodel, from date and value alone', () => {
    const checks = checkRecord(subject, [], detail({ d: '2024-05-01', w: 'INTREN', v: 80_000, s: null }))
    const check = checks.find((c) => c.id === 'permit-no-remodel')
    expect(check?.detail).toBe(
      'A permit was issued on 2024-05-01, with a declared value of $80,000.',
    )
  })

  it('lines a permit up with the recorded remodel year', () => {
    const remodelled = { ...subject, remodel: 2024 }
    const checks = checkRecord(remodelled, [], detail({ d: '2023-11-01', w: 'INTREN', v: 30_000, s: 100 }))
    const check = checks.find((c) => c.id === 'permit-remodel')
    expect(check?.detail).toBe(
      'A permit was issued on 2023-11-01, with a declared value of $30,000. The record shows a remodel in 2024.',
    )
  })

  it('does not fire on a small permit with no remodel recorded', () => {
    const checks = checkRecord(subject, [], detail({ d: '2024-05-01', w: 'GAS', v: 2_000, s: null }))
    expect(checks.map((c) => c.id)).not.toContain('permit-no-remodel')
  })
})
