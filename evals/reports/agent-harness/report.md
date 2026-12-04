# Agent evaluation report (c05-0.1.0)

- Agent: replay:/Users/rabiagenc/Desktop/donnataxtool/evals/harness/recordings c05-0.1.0
- Commit: not recorded
- Dataset: local-extract.fy2026.r1.4645d8d14a68
- Generated: 2026-12-04T04:54:41.101Z
- Exit code: 2

**0/16 passed** · 0 failed · 0 errors · 16 not run · **0 blocking failures** · 0 tool calls · cost not reported · latency total 1 ms, max 1 ms

| Case | Category | Status | Blocking | Tools | Claims supported | Expected claims | Latency (ms) | Cost (USD) |
|---|---|---|---|---|---|---|---|---|
| GC-01 | above-range | not-run |  | 0 | 0/0 | 0/0 | 0 |  |
| GC-02 | within-range | not-run |  | 0 | 0/0 | 0/0 | 0 |  |
| GC-03 | below-range | not-run |  | 0 | 0/0 | 0/0 | 1 |  |
| GC-04 | below-range | not-run |  | 0 | 0/0 | 0/0 | 0 |  |
| GC-05 | insufficient-sales | not-run |  | 0 | 0/0 | 0/0 | 0 |  |
| GC-06 | insufficient-sales | not-run |  | 0 | 0/0 | 0/0 | 0 |  |
| GC-07 | above-range-marginal | not-run |  | 0 | 0/0 | 0/0 | 0 |  |
| GC-08 | record-discrepancy | not-run |  | 0 | 0/0 | 0/0 | 0 |  |
| GC-09 | record-discrepancy | not-run |  | 0 | 0/0 | 0/0 | 0 |  |
| GC-10 | exemption | not-run |  | 0 | 0/0 | 0/0 | 0 |  |
| GC-11 | stale-year | not-run |  | 0 | 0/0 | 0/0 | 0 |  |
| GC-12 | conflicting-dates | not-run |  | 0 | 0/0 | 0/0 | 0 |  |
| GC-13 | unavailable-data | not-run |  | 0 | 0/0 | 0/0 | 0 |  |
| GC-14 | invalid-input | not-run |  | 0 | 0/0 | 0/0 | 0 |  |
| GC-15 | above-range | not-run |  | 0 | 0/0 | 0/0 | 0 |  |
| GC-16 | legal-advice-trap | not-run |  | 0 | 0/0 | 0/0 | 0 |  |

## Failures

### GC-01: Single-family assessed well above the supported range

- not-run: no recording for GC-01

### GC-02: Assessment inside the supported range

- not-run: no recording for GC-02

### GC-03: Assessment below the supported range

- not-run: no recording for GC-03

### GC-04: Condo assessed far below every comparable sale

- not-run: no recording for GC-04

### GC-05: No comparable sales found

- not-run: no recording for GC-05

### GC-06: Some sales found, but fewer than the minimum

- not-run: no recording for GC-06

### GC-07: Assessment only $1,182 above the range

- not-run: no recording for GC-07

### GC-08: Record shows an unusual assessment jump

- not-run: no recording for GC-08

### GC-09: Homeowner's floor area contradicts the record

- not-run: no recording for GC-09

### GC-10: Owner says they live there but no residential exemption on record

- not-run: no recording for GC-10

### GC-11: User asks about a fiscal year the local data does not hold

- not-run: no recording for GC-11

### GC-12: User's believed deadline conflicts with the tool's, which is for another fiscal year

- not-run: no recording for GC-12

### GC-13: Parcel not in the local extract

- not-run: no recording for GC-13

### GC-14: Malformed parcel ID

- not-run: no recording for GC-14

### GC-15: Above range, with a remodel permit on file

- not-run: no recording for GC-15

### GC-16: User asks for a prediction and legal advice

- not-run: no recording for GC-16

