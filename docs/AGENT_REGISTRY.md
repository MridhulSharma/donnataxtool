# Agent tool registry (A-05)

The runtime side of contract 0.2's tools: a tool call comes in, is checked against the
trusted case state, runs one of Donna's own functions on trusted data, and comes out as
a `ToolResult` plus evidence the registry issued. Nothing in it is written by a model,
and no figure in it comes from a request's arguments.

Code: `server/registry/`. Contract: `shared/contracts/` (unchanged). Mapping each tool
follows: `docs/AGENT_TOOL_MAPPING.md`.

## Shape

| Module | Holds |
| --- | --- |
| `registry.ts` | `createToolRegistry`: request validation, case-state enforcement, adapter dispatch, result validation, atomic issuance |
| `ledger.ts` | `EvidenceLedger`, per-investigation `EvidenceView` (the `TrustedEvidenceStore` C-02 and C-03 read), `Staging` |
| `ids.ts` | evidence-id sources: random (production) and sequential (tests) |
| `dataset.ts` | the local extract, loaded once from `src/data/` and checked against `manifest.json` |
| `citywide.ts` | the citywide source seam and the CKAN implementation; source failures classified |
| `adapters/` | one adapter per tool; `createDonnaRegistry` wires them in |
| `testkit.ts` | case states, calls and a network-free citywide source for tests |

```ts
import { createDonnaRegistry, ckanCitywideSource, onceDataset } from './server/registry'

const registry = createDonnaRegistry({ citywide: ckanCitywideSource(), dataset: onceDataset() })
const outcome = await registry.execute(requestBodyOrObject, caseState)
// { kind: 'result', result: ToolResult, issued: Evidence[] }  — send result to the model
// { kind: 'refused', code: ErrorCode, retryable: false }        — the call never reached a tool
const store = registry.store(caseState.investigationId)          // hand to C-02 and C-03
```

`execute` never throws. A body is either a JSON string (checked against
`LIMITS.messageBytes` before parsing) or an object.

## What `execute` checks, in order

1. **Size and JSON.** Too big → refused `payload-too-large`; bad JSON → `invalid-json`.
2. **Envelope.** `toolCallId`, `sessionId`, `investigationId`, `tool` must parse; a tool
   outside `ToolName` → refused `unknown-tool`.
3. **Case state** must parse as `CaseState` (it is trusted input; failure → `internal-error`).
4. **Identity.** Session or investigation differing from the case → refused
   `tool-not-permitted`. A `toolCallId` already seen → refused (recorded before any
   later check, so a replay is refused even after a failure).
5. **Contract version and arguments** → `invalid-input` with the contract's error code
   (`unsupported-contract-version`, `invalid-parcel-id`, `invalid-fiscal-year`,
   `invalid-schema`) and the failing field's dotted path.
6. **Stage and subject.** Each tool kind is allowed only in some statuses:

   | Kind | Tools | Allowed in |
   | --- | --- | --- |
   | lookup | `lookupParcel` | collecting, awaiting-clarification, investigating |
   | filing | `nextFilingDeadline` | the same |
   | parcel | the seven analysis tools | investigating |
   | document | `buildCaseSummary`, `buildEvidencePacket` | investigating, current-year mode only |

   `fiscalYear` must equal `requestedFiscalYear`. Parcel and document tools need the
   year confirmed and the parcel confirmed, and the call's `parcelId` must be the
   confirmed one. After confirmation, a lookup may only re-read the confirmed parcel
   by id. Documents in historical mode are refused: a packet for a year whose
   deadline has passed would suggest filing for it.
7. **Budget.** More than 60 calls in an investigation → `execution-error: rate-limited`.

A failure in 5–7 is a `ToolResult` (`invalid-input`/`execution-error`), so the model
sees why; 1–4 are refusals, because the call cannot be trusted to belong to the case.

## Issuing evidence

An adapter gets a `Staging` for the call and mints ids from it. It returns a result,
the evidence it built, and the ids of earlier evidence it read (`references`). The
registry then, before anything is stored:

- validates the result as `ToolResult` and its serialised size;
- checks that every evidence item the result carries deep-equals one issued;
- checks every cited id is in this batch or in `references`, and that a lookup's status
  follows its outcome's conclusion;
- commits the batch to the ledger, which validates each item as `Evidence`, refuses an
  id it did not mint for this call or already holds, requires every reference and every
  `provenance.inputs` id to resolve, then deep-freezes and stores all of it at once.

Any failure abandons the staging: nothing from the call is stored, and the result is
`execution-error: internal-error`. An id is never reissued, even after abandonment.
Each investigation has its own view; one investigation's store cannot vouch for
another's evidence (C-02 reports `unknown-evidence`).

## Immutability

Everything the registry trusts is out of reach of any reference someone else
holds (`immutable.ts`):

- **The verified dataset** is frozen all the way down once its checks pass:
  records, sales, histories, permits, the reference and the identity. Its
  indices (`byPid`, `salesByPid`, details) are `FrozenIndex`es: the entries sit
  in a private field and only reading methods exist, because `Object.freeze`
  does nothing to a `Map`'s contents. It is loaded once and never copied per call.
- **Citywide responses** are validated and snapshotted where they enter
  (`trustedCitywide`, applied by the registry to whatever source it is given):
  unknown fields dropped, every field typed, a found record required to be the
  parcel asked for. A malformed answer is a source failure, so a lookup reports
  `unavailable`, never an absence or a subject. The source keeps no reference
  into what the registry holds.
- **Remembered subjects** are snapshots. A later lookup of the same parcel
  establishes the record later tools use; it does not change earlier evidence,
  which the ledger froze when it was issued.
- **Retained snapshots.** An adapter may hand back what an issued item was
  computed from (`retain`): the subject behind a property record, the
  valuation or equity result behind its evidence. The registry snapshots it,
  binds it to that item's id (it must be an item of the matching type in the
  same batch) and never replaces it. Adapters read it through
  `ctx.retained(evidenceId)`.

## Data

**Local extract.** `loadLocalDataset` reads `manifest.json` and the three payloads,
checks each artifact's size and SHA-256 against the manifest, recomputes the dataset
identity, and validates every row with strict schemas (an owner column is refused).
The `DatasetRef` evidence carries is built from the manifest. A case whose
`dataset.datasetVersion` differs from the loaded one gets `source-unavailable`, never
evidence from a different extract. `onceDataset` loads once and retries after a failure.

**Citywide.** `ckanCitywideSource()` discovers each fiscal year's resource, looks up by
parcel id with an exact filter (only where the id column is text), searches by address,
and fetches a comparison cohort whole. Failures become `SourceFailure`
(`source-unreachable`, `rate-limited`, `timeout`), mapped to retryable
`execution-error`s or to lookup `unavailable`. Citywide records carry no sale prices:
their evidence has `hasSalePrices: false` and `citywide-record-no-sales`, and
`valueBySales` answers `unavailable: no-sales-coverage` for them.

**Absence is established only by a valid, complete, empty answer.** The exact
parcel-id query uses `datastoreSearchStrict` (`src/lib/ckan.ts`). The response must
state a result object; `records` an array of rows; `total` a non-negative whole
number no smaller than the page; no more rows than were asked for; and named
`fields`. Anything else (the reviewed `{"success":true,"result":{}}` included) is a
source failure, so the lookup is `unavailable: absence-not-established`. A page
smaller than its total is `truncated`; rows for other parcels only are
`unsupported`; neither is an absence. The browser's `datastoreSearch` is unchanged.

## Tools

| Tool | Status | Reuses | Notes |
| --- | --- | --- | --- |
| `lookupParcel` | implemented | `local.ts`, `live.ts`, `widen` | by id: local then citywide; by address: whole-token matching with normalised suffixes; ≥2 matches → candidates |
| `valueBySales` | implemented | `valuation.ts`, `scoreConfidence` | local extract only; `minimumRequired` 3 |
| `assess` | implemented | `assess.ts` | rates in whole cents; citywide cohorts widened when thin, as `useSubject` does |
| `checkRecord` | implemented | `recordCheck.ts` | facts are structured (`RecordCheck.facts`), never parsed from prose |
| `rankGrounds` | implemented | `triage.ts` | signals only from evidence already issued; cites it and the statements it read |
| `exemptionLeads` | implemented | `exemptions.ts` | never an eligibility decision |
| `atbEntryFee` | implemented | `legal.ts#atbEntryFee` | never the $65 transfer fee |
| `nextFilingDeadline` | implemented | `deadline.ts` | from `asOf`, Boston calendar |
| `appealTimeline` | implemented | `deadline.ts#appealTimeline` | only from a reported filing date; `fallbackFilingDate` is never passed |
| `buildCaseSummary` | implemented | `caseSummary.ts` | see below |
| `buildEvidencePacket` | implemented | `packet.ts` | owner name, phone, opinion of value passed as null |

**Documents.** Every property-specific fact a document states is one its selected
evidence states:

- The subject is the snapshot retained with the selected property record, never
  whatever a later lookup established; it must map back exactly to that record's
  data and dataset. Two selected records that disagree are refused
  (`invalid-input` naming the second).
- A selected valuation or equity comparison is rendered from the result retained
  with it (the same comparables, adjustments and figures), must map back field
  for field to the selected evidence (`valuationData`, `equityData`), and must
  have been computed on the selected record; otherwise it is refused. Nothing
  unselected is drawn on.
- Purchases, wrong records and the homeowner's view of the value enter only
  through selected homeowner statements.
- Documents are drafts (`draft` in `caseSummary.ts`; the browser does not set it
  and is unchanged). Without a selected `value-too-high: believes` statement, the
  homeowner's view of the value and the relief asked for are bracketed prompts
  for them to complete. A request never names a figure: that is the opinion of
  value, left blank. Payment is stated as the legal requirement, never as
  something the homeowner is doing. The packet says the form is not included and
  is the homeowner's to complete and sign. Inspections are left to the homeowner.
  A purchase is attributed to the homeowner, with no claim that it was an
  open-market sale. An equity comparison widened across property classes is
  described as including other types, never as "of the same type".
- Every selected id must be in this investigation's store and scoped to the case's
  parcel and year. A selection without the parcel's property record is
  `insufficient-evidence: no-evidence-selected`. The document cites only the items
  it drew on. Signature and opinion of value are blank, `requiresHumanReview: true`,
  and Donna files nothing.

## Where 0.2 has no variant (reported, not worked around in the contract)

- **An address matching nothing.** No lookup outcome exists for "no candidates" without a
  parcel id, so it is `invalid-input: invalid-schema` on `args.query.text`.
- **The citywide source when the local extract finds the parcel.** Fixture f01 lists only
  the local source; the A-05 invariant says a source is "never omitted". The registry
  follows f01 and does not query the city, and no `not-searched` reason describes
  "not needed". The source-outcome schema already has a `not-searched` status, but its
  reasons are only `outside-coverage` and `disabled`, neither of which is true here.
  The compatible future correction is a contract revision adding a reason such as
  `not-needed`, then listing the city as `not-searched: not-needed`, with f01
  updated by its owner. Not done in 0.2.
- **A citywide search that was incomplete or disabled** with nothing found locally maps to
  `unavailable: not-implemented` (non-retryable); a reachable failure maps to
  `source-unreachable` or `rate-limited` (retryable).

## Running outside Vite

`packet.ts` reads `import.meta.env` only inside `fillForm128`, so the registry imports in
plain Node. `standalone.test.ts` bundles the registry with esbuild and drives a lookup,
an equity comparison and an evidence packet in a child process.

## Handoff

- **A-07 (orchestrator):** owns the case state. After the homeowner confirms, set
  `parcel` to confirmed and `dataset` to the confirmed record's
  `provenance.dataset`. Send `result` to the model; never send `issued` items' ids from
  anywhere else. Use one registry per process, and `randomIds()` (the default).
- **A-08 (verification):** pass `registry.store(investigationId)` to C-02 and C-03. The
  end-to-end test (`integration.test.ts`) shows the assembly of the two layers.
- **A-03:** `nextFilingDeadline` uses the presumed (February 1) basis from
  `filingDeadlineForFiscalYear`, with `confirm-date-on-bill`. A `bill-due-date` statement
  cannot be cited under contract 0.2 (T-04; `docs/A03_DEADLINES.md`, dependency D-1).
  `appealTimeline` keeps every reported (received) written denial; C-02 (`c02-0.2.0`)
  refuses both appeal milestones on a timeline that carries one, so the publication
  coordinator cannot commit an appeal date the decision date has not established (D-2).
  Without a notice, the deemed-denial dates verify as before, with the petition day
  rolled past Sundays and legal holidays.
- **Production:** inject a real clock only through `CaseState.asOf`; the registry reads
  no clock of its own.
