# Synthetic demonstration dataset (A-05s)

A small, hand-written, entirely fictional FY2027 dataset that the assisted-mode
demonstration can run on. The actual A-05 registry and adapters read it, and
the deterministic functions in `src/lib` compute every result. No answer is
stored. Server-only: nothing in `src/` imports it.

| Module | Holds |
| --- | --- |
| `server/demo/dataset.ts` | the fictional rows, `syntheticDemoDataset()`, `DEMO_PARCELS` |
| `server/demo/registry.ts` | `createDemoRegistry({ mode: 'synthetic-demo' })` |
| `server/demo/demo.test.ts` | every scenario and isolation check, with network access stubbed to fail |

## Reference

```json
{ "source": "synthetic-fixture", "datasetVersion": "synthetic.demo.fy2027.v1",
  "fiscalYear": 2027, "valuationDate": "2026-01-01", "hasSalePrices": true }
```

The dataset holds 20 parcels (15 single-family `R1`, 5 condominium `CD`), 10
recorded sales (one of them not at arm's length, which the valuation screens
out) and 2 detail records. The rows use the extract's compact format and go
through the same validation, coverage checks and deep freezing as the real
extract (`constructDataset` in `server/registry/dataset.ts`).

## Why the data is fictional

Each point below holds independently, so privacy does not rest on a geographic
claim alone:

- The rows were written by hand. None was derived from `02134.db`, the extract
  or any other record.
- Parcel ids are `99` followed by eight digits. Boston wards run 01–22, and the
  test checks that no id appears in the real extract.
- Every address is on Fictional Way, Sample Lane, Example Court or Demo Row and
  ends in `(DEMO)`. The test also checks that no address appears in the real
  extract.
- The ZIP is `00000`, which is never issued.
- Coordinates are in open water in Massachusetts Bay.
- No row has an owner field. The strict payload schema would refuse one.

## Parcel catalogue and scenarios

Results are shown as the registry returns them with an as-of date of
2026-12-02.

| # | Parcel | Address | Tool | Result |
| --- | --- | --- | --- | --- |
| 1 | `9900010101` | 101 Example Court | `lookupParcel` | found; `coverage: local-detail`; the city is not asked |
| 2 | `9900010101` | 101 Example Court | `valueBySales` | **above range**: assessed $960,000, range $672,326–$679,196, 7 comparables, `unadjusted`, 12-month window |
| 3 | `9900010102` | 102 Example Court | `valueBySales` | **within range**: assessed $684,000, range $680,525–$687,479, 7 comparables |
| 4 | `9900020101` | 201 Demo Row Unit 1 | `valueBySales` | **insufficient sales**: 1 found, 3 needed (window widened to 48 months) |
| 5 | `9900010101` | 101 Example Court | `assess` | **scored**: 13 comparables, rate 58537 against a median of 40244 (cents per sq ft: $585.37 against $402.44), ratio 1.45, out of line |
| 6 | `9900010103` | 103 Example Court | `assess` | **abstains**: `no-floor-area` |
| 7 | `9900010101` | 101 Example Court | `checkRecord` | questions: `condition` (VG), `remodel` (2016), `permit-remodel`, `no-residential-exemption` |
| 8 | `9900010101` | 101 Example Court | `exemptionLeads` | residential exemption `missing` (owner-occupied on the record); `eligibilityDetermined: false` |
| 9 | `9900099999` | (none) | `lookupParcel` | `absence-not-established`; the city is `not-searched: disabled`; no network call |

Other results:

- `9900010102` scores within range on equity (ratio 1.02), and its record already shows the residential exemption (`applied`).
- `9900020101` abstains on equity with `too-few-comparables` (4 of 5).

The valuation uses its two-parameter fallback (`unadjusted-comparison`),
because the regression needs 30 sales and the time trend needs 15. The tests
compare every analytical item with `valuationData(valueBySales(...))` and
`equityData(assess(...))`, run on the same rows. These figures are therefore
what the methodology produces on this data. The methodology was not tuned to
produce them.

### Reference dates

| asOf | FY2027 mode | `nextFilingDeadline` |
| --- | --- | --- |
| 2026-12-02 | `current-year` | 2027-02-01, `upcoming` |
| 2027-03-01 | `historical` | 2028-02-01 (FY2028), `upcoming` |

A deadline is a legal calculation with no dataset, so it does not carry
`synthetic-data`.

## Guarantees

- **Explicit mode.** `createDemoRegistry` throws `DemoModeRequired` unless it
  is given `mode: 'synthetic-demo'`.
- **The citywide source is off.** `citywide: null`, so the city's records are
  recorded as `not-searched: disabled`.
- **Synthetic data is always labelled.** Before validation, the registry adds
  `synthetic-data` to every item whose provenance cites a synthetic dataset,
  and to every lookup outcome with a synthetic source. It adds the label to
  the issued batch and to the evidence carried in the result alike, so the two
  stay identical. Adding it twice has no effect.
- **No mixing.** `ctx.dataset()` refuses with `source-unavailable` in these cases:
  - a case established on another source;
  - a case established on another version of the same source;
  - a synthetic dataset read for a case on the local extract or the city's
    records, or the reverse.
  A case with no dataset yet may read either.
- **The real loader is unchanged.** `loadLocalDataset` still verifies the
  manifest, digests, sizes, identity and payloads, and it can only return
  `local-extract`.
- **Document tools still refuse.** `buildCaseSummary` and `buildEvidencePacket`
  return `tool-not-permitted` for synthetic evidence.
- **No new dependencies and no network access.**

A synthetic dataset reference authorizes nothing beyond itself. It does not
permit sending homeowner free text or any real property data to a provider.

## Integration requirements

- **A-07** builds its registry with `createDemoRegistry({ mode: 'synthetic-demo' })`.
  It runs `lookupParcel` before its first model call and sets
  `caseState.dataset` to the synthetic reference from the confirmed record. A-06
  refuses a case with no dataset.
- **Bootstrap** (`server/bootstrap.ts`) chooses the demo registry only in explicit
  local synthetic-demo mode, refuses NODE_ENV=production and never falls back to it.
- **Publication (A-08)** must not publish synthetic evidence to production.
  A-05s adds no publication path.

### Combined regression checklist

The combined branch exercises these boundaries in
`server/integration/runtime.test.ts`, the affected component tests and the executable
publication handoff tests. See AGENT_RUNTIME_INTEGRATION.md for runnable commands:

1. `vi.stubGlobal('fetch', …)` throws, and the test counts calls.
2. `const registry = createDemoRegistry({ mode: 'synthetic-demo', ids: sequentialIds('int') })`.
3. With a collecting case state (`requestedFiscalYear: 2027`,
   `asOf: '2026-12-02'`, `dataset: null`), execute `lookupParcel` for
   `9900010101`. Take the `property-record` and the reference it cites.
4. Build the confirmed case:
   `{ parcel: confirmed 9900010101, analysisMode: 'current-year', dataset: REF }`.
   Execute `valueBySales` and `assess`.
5. Build a `ModelRequest` from that case and the issued evidence. Call A-06's
   privacy check (`server/provider/privacy.ts`) and the factory's `generate`
   with a scripted transport.
   - **Expect:** accepted. The scripted transport receives a body with
     `synthetic.demo.fy2027.v1` and the `99…` parcel ids, no `local-extract` or
     `analyze-boston-ckan` reference, and no owner name.
6. Repeat with `dataset: null`.
   - **Expect:** refused before reservation, with the session's spend unchanged.
7. Repeat with one `property-record` from `createDonnaRegistry` (a real
   extract item) added to the evidence.
   - **Expect:** refused before reservation.
8. Add a `ModelMessage` with role `user`.
   - **Expect:** refused.
9. Call the critic for a parcel that `generate` has proved synthetic.
   - **Expect:** accepted.
10. Call the critic for a parcel that `generate` has not proved synthetic.
    - **Expect:** refused.
11. Pass `buildEvidencePacket` the synthetic evidence ids.
    - **Expect:** `tool-not-permitted`.
12. Check that `fetch` was called 0 times, and that every issued item carries
    `synthetic-data`.
