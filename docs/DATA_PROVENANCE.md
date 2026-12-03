# Data provenance

How Donna's local dataset is identified, built, checked and updated. This implements
A-02 (decisions D-01 to D-05 in [`LEVEL_REUSE_PLAN.md`](LEVEL_REUSE_PLAN.md)), on the
evidence in [`LEVEL_DONNA_AUDIT.md`](LEVEL_DONNA_AUDIT.md) §2.

This document covers the **local extract** only: the records for the ZIPs listed in the
manifest, with sale prices. Citywide records come from the Analyze Boston CKAN API at run
time, have no sale prices, and are not described by this manifest.

## Files

| File | What it is |
| --- | --- |
| `src/data/parcels.json` | one record per parcel |
| `src/data/sales.json` | recorded transfers, screened for arm's length, each exclusion with its reason |
| `src/data/details.json` | per parcel: up to 8 years of assessment history and up to 12 recent permits |
| `src/data/manifest.json` | what the three were built from, by which rules, their digests, the dataset version and the quality audit |
| `scripts/extract.mjs` | the command (`npm run data`) |
| `scripts/lib/extract-core.mjs` | what is extracted: `extractDataset`, `RULES`, `RULES_VERSION`, `screenSale`, `sourceQuality` |
| `scripts/lib/integrity.mjs` | `checkPayloads` and `checkManifest` |
| `scripts/lib/provenance.mjs` | `datasetIdentity`, `buildManifest`, `serialize` |
| `scripts/lib/source.mjs` | `takeSnapshot`, `assertStandaloneSource`: the standalone-snapshot source policy |
| `scripts/lib/publish.mjs` | `publishDataset`, `recoverInterrupted`: staged, restorable publication |
| `scripts/__tests__/` | synthetic-database, publication and command tests, and checks of the committed dataset |

The app loads only the three payloads. The manifest is not imported by the app, so it
adds nothing to the bundle.

## Source identity

The source is `02134.db`: a SQLite database of City of Boston assessing, sales,
assessment-history and permit records for ZIP 02134. It is a local input, gitignored and
never committed.

The manifest identifies it **by content digest** (`source.sha256`, SHA-256 of the file's
bytes), its size, and a row count per table. That is all it proves: a later run read a
file with exactly these bytes. It does not prove where the file came from, or that it is
the physical file any earlier payload was built from. The A-00 audit established that the
committed payloads reproduce exactly from a database with this digest (§2.2), not that
this was the original file.

The manifest names the source only as `02134.db`. No local path is recorded, and a test
fails if one appears.

### The standalone-snapshot policy

The digest must identify exactly the content the extraction reads. SQLite does not
guarantee that for a database file on its own:
- in WAL mode, committed transactions can sit in a `-wal` file beside the database until
  a checkpoint moves them in;
- a `-journal` file means a transaction was in progress or interrupted.

Hashing the main file while SQLite reads through such a sidecar would record one content
and extract another. So the extraction (`scripts/lib/source.mjs`) works like this:

1. **Only a standalone SQLite file is accepted.** It must be a regular file with the SQLite
   header, with no non-empty `-wal` and no `-journal` beside it. Otherwise the run is
   **refused**: the sidecar may hold committed data, and ignoring it would be silent. An
   empty `-wal`, which a checkpointed WAL database leaves, holds nothing and is accepted.
   - The remedy is a standalone copy, made by a person, e.g.
     `sqlite3 source.db "VACUUM INTO 'standalone.db'"`. The extraction never
     checkpoints, opens or otherwise writes the source.
2. **The bytes are read once and hashed.** Those exact bytes are written to a private
   temporary file, and SQLite opens only that copy. Nothing, not even a `-shm`, is created
   beside the original, and nothing written to it later can reach the extraction.
3. **`PRAGMA quick_check` must pass** on the copy, so a copy torn by a concurrent writer is
   refused rather than read.
4. **After extraction, the original is hashed again and its sidecars re-checked.** If
   either changed, the run is refused and nothing is published.
5. **The copy is always removed**, whether the run publishes or refuses, including when
   writing the copy itself fails (e.g. a full disk).

The audited `02134.db` is a rollback-journal database (header bytes 18–19 are `01 01`)
with no sidecars, so it is standalone, and its digest is unchanged by this policy.

## Dataset identity

A source digest alone does not identify a dataset: the same database run through
different rules gives different payloads. The dataset is identified by a digest over
three things together (`scripts/lib/provenance.mjs#datasetIdentity`):

1. the source digest;
2. the extraction rules version (`RULES_VERSION`);
3. the SHA-256 of each payload file, by name.

```
datasetSha256  = SHA-256 of {"source", "rulesVersion", "artifacts": [[name, sha256], ...]}
datasetVersion = local-extract.fy<fiscal year>.r<rules version>.<first 12 hex of datasetSha256>
```

For example `local-extract.fy2026.r1.4645d8d14a68`.

- **A new source digest always gives a new version**, even if every payload came out the
  same. Changed source data is never identified as the previous dataset.
- New rules or a changed payload also give a new version.
- An identical re-run gives the identical version.

`identity.artifactSetSha256` is a digest over the payloads alone. It shows whether two
datasets with different sources happen to have the same output.

`datasetVersion` matches the contract's `DatasetVersion` pattern, so the A-01 0.2
contracts are unchanged (audit C-9).

## Manifest structure

| Field | Holds | In the identity? |
| --- | --- | --- |
| `manifestVersion` | the manifest's own format version (1) | — |
| `datasetVersion` | as above | is the identity |
| `identity` | `datasetSha256`, `artifactSetSha256`, and the basis in words | yes |
| `source` | id, file name, description, `sha256`, `bytes`, row count per table | `sha256` |
| `extraction.rulesVersion` | the rules version | yes |
| `extraction.rules` | every rule constant (eligibility, nominal-price ceiling, permit window and cap, history cap, permit text policy, fiscal-year gate and per-parcel policy) | via the version |
| `extraction.implementation.files` | SHA-256 of each extraction script | no |
| `coverage` | fiscal year, valuation date (January 1 before it), ZIPs | via the payloads |
| `artifacts` | per payload: name, `sha256`, `bytes`, record count | yes (`sha256`) |
| `quality.source` | counts that describe the source (below) | no |
| `quality.extraction` | every record read, written and left out, by rule | no |
| `quality.integrity` | `failures` (always empty in a written manifest) and observations | no |
| `run` | `extractedAt` (UTC instant), `extractedOn` (Boston day), `gitRevision`, `implementationCommitted` | **no**: volatile |

Everything outside `run` is a pure function of the source, the rules, the code and the
output. Two extractions of the same source by the same code differ only in `run`.

`gitRevision` is the commit `HEAD` pointed at when the extraction ran.
`implementationCommitted` says whether the extraction scripts matched that commit. The
script digests are the reliable link between code and output: a test fails when a script
in the tree no longer matches the digest the manifest recorded.

## Reproducibility

The payloads carry **no timestamp**. The extraction date used to be written into
`parcels.json` as `generated`, which changed the file on every run. It has moved to the
manifest's `run` block. No part of the app read it.

Payloads are serialised exactly as before (`JSON.stringify`, no whitespace). Row order
comes from the same SQL `ORDER BY` clauses as before. Where those leave ties, the order is
SQLite's for this file, which is the same for the same bytes.

To check a checkout against its source without writing anything:

```
npm run data -- --check          # or: --db <file> --check
```

This re-extracts from a snapshot of the source. It then confirms that every payload's
digest matches both the manifest and the file in `src/data`, and that the manifest's
stable fields match a fresh extraction. It exits non-zero otherwise, and it **never
writes**: if it finds an interrupted publication, it reports it and stops, leaving
recovery to `npm run data`.

When `02134.db` is at the project root, the test suite does the same
(`scripts/__tests__/committed-data.test.mjs`); without it, those two tests are skipped and
say so.

## Publication and recovery

A dataset generation is four files: the three payloads and the manifest. They must be
seen together. A filesystem cannot replace four files in one atomic step, and this
procedure does **not** claim to. What it does guarantee is that every interruption
ends in **one complete, verified generation**: either the previous one or the new one.
If that cannot be established safely, it refuses and changes nothing.

### One owner for every operation

Publication, rollback, recovery and clean-up all run under **one exclusive local owner
record**, `src/data/.publish-owner.json`, holding the process id, host and a random token.
- **Held for the whole operation.** It is taken before the operation first looks at
  the work state (`src/data/.publish/`), and given up only after the operation's
  clean-up has finished or failed.
- **Created with `link(2)`.** This fails if the record already exists, so two processes
  cannot both create it. There is no gap between checking and taking.
- **A live owner is never disturbed.** Any other publication or recovery is refused
  ("Another publication or recovery is running … Nothing was changed"), and touches
  nothing. `--check` only reads: it reports the state and writes nothing.
- **A record whose process has exited is taken over by exactly one process.** That
  process first creates, again with `link(2)`, a marker named after the stale record's
  token, then replaces the record **only if it still carries that token**. A decision
  made about an old record can therefore never displace a later owner. A second process
  trying to take over the same record finds the marker and is refused.
- **Given up only by its owner.** Release removes the record only if it still names
  this operation.
- **Uncertainty is refused, never cleared.** That covers:
  - an unreadable or malformed record;
  - a record from another host;
  - a takeover whose own process died between creating its marker and replacing the
    record;
  - a journal this code did not write.

  A person checks that nothing is running and removes the named file.

### The steps and the journal

`.publish/` holds the staging, the backups and `journal.json`. The journal is always
replaced whole (written aside, flushed, renamed).

1. **Own.** Take the owner record.
2. **Stage.** Create `.publish/` and record `staging`. Write all four new files into
   `.publish/staged/`, each flushed to disk.
3. **Validate.** Read the staged files back from disk and run every integrity check and
   the manifest check on those bytes.
4. **Preflight.** The directory and every live file must be writable (a read-only live
   file stops the run here, with its error code, e.g. `EACCES`).
5. **Back up.** Copy every live file into `.publish/backup/`, flush, then record
   `replacing`.
6. **Replace.** Rename each staged file over its live file, the manifest last.
7. **Verify.** Read the complete live generation back: it must pass every check and
   equal the staged bytes.
8. **Commit.** Record `committed`. Only now may the backups be deleted.
9. **Clean up.** Remove `.publish/`.
10. **Release.** Remove the owner record.

If steps 6–7 fail, the **rollback** runs. Recovery from `replacing` runs **the same
function**:
- **R1. Restore.** Restore every file from its backup (removing any that did not exist).
- **R2. Verify the restore.** Every live file must equal its backup byte for byte.
- **R3. Record `restored`.** Only now may the backups be deleted.
- **R4. Clean up and release**, as in steps 9–10.

`.publish/` is removed **only in a terminal state** (`committed` or `restored`) **or
while still `staging`**. So a clean-up that is cut short (even one that removed the
journal before the backups) never leaves anything that calls for a restore.

### Every transition, interrupted before and after

| Interrupted | What is on disk | What the next `npm run data` does |
| --- | --- | --- |
| before or after 1 (own) | possibly a stale owner record, no `.publish/` | takes the record over; nothing to recover |
| during 2–5 | `.publish/` with no journal, or `staging`; live files untouched | discards the staging |
| after `replacing` is recorded, during 6, or during 7 | `replacing`, complete backups, live files possibly mixed | rollback R1–R4: the previous generation |
| during R1 or R2 (restore fails, e.g. an unreadable backup) | still `replacing`, backups intact | retries the rollback; it stays retryable until it succeeds |
| after `committed` (8) | `committed`; the new generation is complete | keeps the new generation, finishes clean-up |
| after `restored` (R3) | `restored`; the previous generation is complete | keeps the previous generation, finishes clean-up |
| during 9 / R4 (clean-up) | `committed`, `restored`, or **no journal** with leftover files | keeps the live generation, finishes clean-up (no journal means the live files are complete) |
| after 9, before 10 (release) | a stale owner record only | takes it over; nothing to recover |
| any point, while the owner is still running | anything | **refused, nothing touched** |
| during a takeover, its process dies | stale record plus a marker naming a dead taker | **refused as uncertain** for a person to resolve |

What the command reports:
- **A failure before step 6** leaves every live file **byte-for-byte unchanged**.
- **A failure in steps 6–7** returns only after the previous generation has been
  restored and verified.
- **A failure in clean-up after `committed`** leaves the new generation live. The
  command prints a warning and exits successfully, because the dataset is published.
- **A failure in clean-up after `restored`** reports the original failure, says the
  previous dataset was restored, and leaves clean-up to the next run.
- **Each single replacement is atomic.** `rename` within one directory replaces a file
  whole.

### The limits

- **The four replacements are not atomic together.** During steps 6–7 (milliseconds), a
  reader could see some new files and some old ones. Nothing reads `src/data` while the
  command runs: the app reads it at build time and the tests when they run. A mix left
  behind would be detected by the committed-data tests and `--check` as a digest
  mismatch.
- **Liveness is judged by process id on one machine.**
  - If the operating system has reused a dead owner's process id, the owner looks alive.
    The run is then refused (the safe direction) until a person removes the record.
  - A checkout shared between machines is not supported: a record from another host is
    always uncertain.
- **Durability across a power failure depends on the filesystem honouring `fsync`.**
  Files are flushed, and directories are flushed where the platform allows it.
- **This is a single-publisher offline tool.** Ownership makes an accidental overlap
  safe; it does not queue or coordinate concurrent publishers. The second run is
  refused and must be run again.

## Updating the source

Before each filing season, or whenever a new database arrives:

1. **Place the new database** at the project root as `02134.db`, or pass `--db <file>`.
2. **Run `npm run data`.** It refuses, and writes nothing, if the source digest differs
   from the committed manifest's. That stop is deliberate: a new source is a new dataset,
   and a person must accept it.
3. **Review before accepting.**
   - Run `npm run check:source` for the published fiscal year.
   - Compare table counts with the previous manifest's `source.tables`.
   - Expect a new `coverage.fiscalYear` if the city has published one.
4. **Run `npm run data -- --accept-new-source`.** The extraction still refuses if the
   fiscal year cannot be read, the history is inconsistent, too few parcels agree with the
   year, or any integrity check fails.
5. **Review the diff of `src/data/manifest.json`.** Look especially at:
   - `quality.extraction.parcels.withheldForFiscalYear`;
   - `notPositiveAssessmentByLandUse`;
   - the integrity observations.
6. **Run the full test suite.** The figures pinned to this dataset (4,284 parcels, 144
   exclusions, 5,338 sales) will fail and must be updated **deliberately**, in the same
   commit, with the reason.
7. **Commit the four files in `src/data/` together.** Never commit a payload without the
   manifest that describes it; a test fails if they disagree.

**Changing the extraction code.** If the payloads change, bump `RULES_VERSION` in
`scripts/lib/extract-core.mjs` and record why in the comment above it. The command
refuses to write output that changed under the same source and the same rules version.

If the payloads do not change (a refactor, a comment), re-run `npm run data` anyway, so
that the manifest's script digests name the code in the tree. The dataset version stays
the same.

## Parcel eligibility (D-02)

A parcel is extracted when `total_value > 0` and it has an address. This is unchanged.

The source's `parcel` table has 4,428 rows. 144 have no positive assessed value, and all
144 have land use `CM`. The extract publishes **4,284** parcels, the same population as
before A-02; it is not expanded to match Level's 4,428.

That `CM` is the condominium "main" record, carrying no value of its own because its
units are assessed separately, is **inferred** from this pattern (audit §2.2). It has not
been confirmed against a City data dictionary.

The manifest records the exclusions by land use (`quality.extraction.parcels.notPositiveAssessmentByLandUse`),
and a test pins 4,284 and 144.

## Quality checks (D-03)

Three layers, kept apart.

**Source quality** (`quality.source`), adapted from Level's audit queries. These are
observations about the database, and none of them rejects a record:
- duplicate parcel ids;
- duplicate sale groups;
- unlinked sales;
- missing sale prices;
- zero or negative prices;
- nominal sales (at or below Donna's existing $10,000 ceiling);
- invalid sale dates (checked strictly);
- parcels without living area;
- parcels without land use;
- history rows without a year;
- duplicate history years;
- permits matching no parcel.

Level's price-per-square-foot count is deliberately **not** reproduced, because it
embodies a screening threshold that A-04 has yet to evaluate.

**Extraction counts** (`quality.extraction`): for parcels, sales, history and permits,
how many were read, written, and left out by which rule.

**Integrity** (`scripts/lib/integrity.mjs`), run on the payloads before anything is
written, and by the tests on the committed files.

*Hard failures* stop the extraction and fail the tests:
- **Shape:** every record carries exactly its published keys, and no others. This is
  also what keeps a stray name or text field from shipping.
- **Identifiers:** parcel ids are ten digits and unique. Every sale and every detail
  entry refers to a published parcel, and every parcel has its detail entry.
- **Fiscal year:** one fiscal year and its valuation date across payloads. Each parcel's
  value equals its own history entry for that year, and no history entry is later than
  the year. History is newest first, with no repeated year.
- **Values:**
  - **Every integer-valued field must be a *safe* integer** (`Number.isSafeInteger`,
    at most 2^53 − 1 in magnitude): assessed, land, building and tax values; sale prices;
    history years and values; floor area, lot, year built and remodelled, bedrooms, units;
    and permit valuations and square feet.
    - A larger number cannot be held exactly. A source REAL such as `1e20` may already
      have lost its digits when SQLite converted it, so it is refused rather than
      published.
    - Integer columns beyond that range cannot reach the checks at all: `node:sqlite`
      throws when it reads one, which stops the extraction.
    - Contract 0.2's `z.int()` has the same safe-integer bound, so every published
      integer is also valid there.
  - Each field keeps its own range:
    - assessed values, sale prices and floor areas are positive;
    - history values are positive;
    - the fiscal year is between 1990 and 2100.
  - Fractional fields (baths, latitude, longitude) must be finite.
  - Area and area source are either both present or both absent.
  - Conditions come from the closed set.
  - Dates are strict calendar dates.
- **Permit work types:** a short uppercase code (`^[A-Z0-9]{2,10}$`, e.g. `INTREN`,
  `ROOF`, `CHGOCC`), or none. Prose in that column stops the extraction **before
  publication**. This is checked on every run, not only by the tests on the committed
  files. All 3,961 work types in the current dataset match it; the other 2 permits have
  none.
- **Sales:** no duplicate transfer. Every sale set aside carries a reason; no
  arm's-length sale carries one.
- **Manifest:** every artifact's digest, size and record count match the bytes. The
  coverage agrees with the payloads, and so do the totals: parcels written, sales written,
  parcels with detail, assessment-history entries (33,634) and permits (3,963).

*Observations* are recorded in the manifest and reject nothing:
- parcels without floor area, with gross area only, without a location, land use or
  condition;
- sales after the valuation date (kept on purpose; the valuation filters them);
- parcels with fewer than 8 history years;
- permits without a work type;
- distinct work types.

Nothing is repaired. A record is extracted as it is, left out by a rule listed in
`extraction.rules` and counted, or the extraction is refused. A-02 adds **no new sale
screen**: `screenSale` is unchanged, and its existing behaviour is pinned by a test. New
screens belong to A-04 and need evaluation first.

## Permit privacy (D-04)

**Policy:** permit free text is not extracted. Before A-02, each permit carried up to 120
characters of its `description`, or of its permit-type text when there was no
description. Free text can hold names, phone numbers and other personal detail, and no
pattern check can establish that it does not. The extraction now **selects only
structured columns**:
- issue date (`d`);
- the city's work-type code (`w`, e.g. `INTREN`, `ROOF`; 38 distinct codes in this dataset);
- declared valuation (`v`);
- square feet (`s`).

The `description`, `comments`, `applicant` and permit-type columns are never read, so
their text cannot reach a payload, a log or the manifest.

**Effect on available evidence.**
- All 3,963 permits and their dates, work types, values and areas are unchanged.
- The two permit record checks (`permit-remodel` and `permit-no-remodel` in
  `src/lib/recordCheck.ts`) still fire on the same facts. Their wording now names the
  date and declared value, without "for <description>".
- For agents, the 0.2 `PermitItem.description` is nullable, so the `permits` evidence
  maps with `description: null`. No contract change is needed.
- What is lost is the human-readable description of the work, which the app no longer
  shows.

Work-type codes are strings from the source too. The integrity check requires short
uppercase codes before anything is published, so prose arriving in that column stops
the extraction.

The extract has never selected the owner, deed-party or applicant columns. Before A-02,
though, a name could have reached a payload inside permit description text. The integrity
shape check now refuses any field outside the published shape.

## Fiscal-year consistency (D-05)

The fiscal year is **read** from the source (`MAX(fiscal_year)` in `assessment_history`),
never assumed. Each input condition has an explicit outcome:

| Input | Outcome |
| --- | --- |
| No fiscal year in the history at all | **refused** |
| A history row with no fiscal year | **refused**: history cannot be labelled |
| A parcel-year recorded more than once | **refused**: the year's value is ambiguous |
| Fewer than 90% of eligible parcels carry the year's value (e.g. the parcel table is last year's, or the newest year is only partly loaded) | **refused**: the label is wrong for the file as a whole |
| A parcel whose value is the year's history value | **extracted**, even if an earlier year had the same value |
| A parcel whose value **disagrees with its own row for the year**, and equals an earlier year's value | **withheld**, counted as `value-matches-earlier-year` |
| A parcel whose value disagrees with its row for the year and matches no earlier year | **withheld**, counted as `value-differs-from-year` |
| A parcel with no history row for the year | **withheld**, counted as `no-history-for-year` |

The order matters. A parcel is first compared with its **own record for the fiscal
year**. Only if it disagrees is the earlier-year match used, and then only to name the
reason. A value that the assessors simply left unchanged from one year to the next agrees
with the current row, and is extracted.

A withheld parcel is not relabelled, repaired or given another year's value. It is left
out with its sales and details, and counted in the manifest. The command prints the
count. On the current source, all 4,284 parcels agree and none is withheld.

**What agreement does and does not establish.** The check compares **one figure**: the
parcel's assessed total against its assessment-history entry for the year. It is a
consistency check between two tables of the same source.
- It does **not** establish the vintage of the parcel's other characteristics (floor
  area, condition, remodel year, rooms), which the source holds only as of its current
  extract (audit §4.4).
- It does **not** establish that the dataset covers every parcel in the ZIPs, nor that
  the source is complete.

The CKAN citywide client and its fiscal-year discovery (including the timezone
correction, #3) are not touched by A-02.

## Future A-05 integration

The tool registry (A-05) builds the agent contracts' `DatasetRef` for local evidence from
the manifest:

| `DatasetRef` (`source: 'local-extract'`) | From |
| --- | --- |
| `datasetVersion` | `manifest.datasetVersion` |
| `fiscalYear` | `manifest.coverage.fiscalYear` |
| `valuationDate` | `manifest.coverage.valuationDate` |
| `generatedOn` | `manifest.run.extractedOn` (a Boston calendar day) |
| `zips` | `manifest.coverage.zips` |
| `hasSalePrices` | `true` |

A test builds this object from the committed manifest and parses it under contract 0.2.
The registry itself is not part of A-02.

`permits` evidence maps each structured permit with `description: null`.
`workType` stays wrapped as untrusted text, as the contract requires.

## Limitations

- Source identity is content-only. Where the file came from is not recorded or verified.
- For ties the SQL does not order, row order relies on SQLite returning ties identically
  for an identical file. It does across repeated runs, but this is not a guarantee
  across SQLite versions. The `--check` command detects a difference if one appears.
- A WAL-mode source with committed changes in its `-wal` is refused, not read. A person
  must make a standalone copy first.
- Publication is restorable, not atomic across the four files. Ownership is exclusive
  but judged by process id on one machine (see "Publication and recovery").
- Non-numeric or non-finite source values in an optional numeric column (e.g. `'N/A'`)
  are still read as missing (`null`), as they were before A-02. Only values that survive
  as numbers are checked for safety.
- The reproduction tests need the source database, which is not in the repository; in
  CI they are skipped.
- Sale screening, duplicate ordering and strict date screening are unchanged here. They
  are A-04's (S-01 to S-05).
