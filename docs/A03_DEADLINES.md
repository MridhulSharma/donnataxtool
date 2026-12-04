# A-03 — Filing deadline and eligibility timeline hardening

Checked 2026-12-04 (`DEADLINE_FACTS_CHECKED` in `src/lib/legal.ts`). Baseline
`da134d1`. Round 1 `df351c2`; round 2 corrects seven review findings
(section 9). Shared contract 0.2 is unchanged: no wire format, schema or
fixture was edited.

## 1. Deficiencies found

| # | Deficiency | Effect on a homeowner |
| --- | --- | --- |
| D1 | **Retroactive deadline.** The manual app printed `nextFilingDeadline(today)` beside the subject's figures. With FY2026 data on 2026-12-04, the summary, packet and referral said "Fiscal year: 2026 … Filing deadline: February 1, 2027", and Form 128 was filled for FY2026. Round 2 found the same defect in Track's not-filed step. | The owner is told to file against an expired year's value. |
| D2 | **February 1 everywhere.** There was no rule for an actual bill mailed after December 31 (s. 57C: May 1 or 30 days after mailing, whichever is later). | Safe in direction, but the owner was never told the year might still be open. |
| D3 | **"Weekend or holiday" was only weekend.** | Mis-states any bill-based date. |
| D4 | **5:00 pm treated as the legal deadline.** | An owner who could still mail that evening was told it was too late. |
| D5 | **Appeal clock counted from the receipt date** (`CaseRecord.decidedOn`, `written-denial-on`), not the date of the decision (s. 65). | Can show an ATB date later than the true one. |
| D6 | **No input validation.** | Silent normalisation of impossible dates. |
| D7 | **Duplicated rule** in the documents adapter and C-02. | The agent and the verifier could drift apart. |
| D8 | **ATB petition day never adjusted** for a Sunday or legal holiday (round 2). | A date that falls on a closed day was shown as the last day; harmless in direction, but wrong. |

## 2. Sources

| Source | URL / location | Status |
| --- | --- | --- |
| G.L. c. 59 s. 59 (abatement deadline) | https://malegislature.gov/Laws/GeneralLaws/PartI/TitleIX/Chapter59/Section59 | Read |
| G.L. c. 59 s. 57C (quarterly due dates; late bills; closed-day roll) | https://malegislature.gov/Laws/GeneralLaws/PartI/TitleIX/Chapter59/Section57C | Read |
| G.L. c. 4 s. 7 cl. 18 (legal holidays, incl. Suffolk) | https://malegislature.gov/Laws/GeneralLaws/PartI/TitleI/Chapter4/Section7 | Read |
| G.L. c. 4 s. 9 (Sunday or legal holiday) | https://malegislature.gov/Laws/GeneralLaws/PartI/TitleI/Chapter4/Section9 | Read |
| G.L. c. 59 ss. 63, 64, 65 (notice, deemed denial, ATB appeal) | https://malegislature.gov/Laws/GeneralLaws/PartI/TitleIX/Chapter59/Section63 (and 64, 65) | Read |
| 831 CMR 1.00, ATB Rules (1.11 postmark rule, 1.36 computation of time); edition effective 1/5/24 | https://www.mass.gov/doc/831-cmr-1-appellate-tax-board-rules-of-practice-and-procedure/download | Read (round 2) |
| State Tax Form 128 and its instructions | `public/forms/form128.pdf` | Read |
| Boston: how to file an abatement; Assessing calendar | https://www.boston.gov/departments/assessing/how-file-real-estate-tax-abatement ; https://www.boston.gov/departments/assessing/assessing-calendar | Read |
| DOR guides ch. 6; IGR/LFO 2019-2; mass.gov Form 128 page | mass.gov | **Unavailable** (HTTP 403 to automated clients in round 1). No rule rests on them. |

## 3. Rules: confirmed and unresolved

### Confirmed

1. **Deadline.** "on or before the last day for payment, without incurring interest … of the first installment of the actual tax bill" (s. 59). Boston is quarterly, so that is **February 1** (s. 57C).
2. **Late actual bill.** If actual bills "are not mailed by December 31", the balance is due "on May 1, or 30 days after the date of mailing, whichever is later" (s. 57C).
3. **Closed days, filing deadline.** A s. 57C due date that "occurs on a Saturday, Sunday or legal holiday" moves to "the next day on which a municipal office is open". Because s. 59 ties the deadline to that payment day, the same roll applies.
4. **Legal holidays** are those of c. 4 s. 7 cl. 18. Fixed dates move to Monday only when they fall on a Sunday.
5. **Suffolk County (round 2 correction).** "'Legal holiday' shall also include, with respect to Suffolk county only, Evacuation Day … and Bunker Hill Day …; provided, however, that all state and municipal agencies … located in Suffolk county shall be open for business". The proviso governs office opening; it does not remove the days' status as legal holidays. Both s. 57C and c. 4 s. 9 roll for a "legal holiday" without reference to whether offices are open, so a Boston payment day, and with it the abatement deadline, rolls past them. Example: a FY2027 bill mailed 2027-05-18 gives Thursday 2027-06-17, Bunker Hill Day, so the deadline is **2027-06-18**.
6. **No extension.** Form 128: the deadline "CANNOT BE EXTENDED OR WAIVED". Boston accepts applications only after the third-quarter bill, for the current fiscal year.
7. **Timely filing at the assessors.** Form 128: filed on time if received by the deadline, or mailed by US Mail, first class, with a USPS postmark on or before it.
8. **Fiscal year.** FY*n* runs July 1 (*n*−1) to June 30 (*n*), valued as of January 1 (*n*−1).
9. **After filing.** Deemed denied 3 months after filing, unless the applicant agrees in writing to extend (s. 64). The ATB petition is due within 3 months of the **date of the decision**, or of the deemed denial (s. 65; Form 128).
10. **ATB petition day (round 2).** The three months are prescribed by statute (s. 65), so **G.L. c. 4 s. 9** governs: a last day that "falls on Sunday or a legal holiday" moves to "the next succeeding business day". Examples: decision 2026-08-29 gives Sunday 2026-11-29, so **2026-11-30**; Monday 2027-07-05 (Independence Day observed) gives **2027-07-06**; Saturday 2027-06-19 (Juneteenth) gives **2027-06-21**. The local filing rule (s. 57C, which names Saturdays) and the ATB rule (c. 4 s. 9, which does not) differ, so they are separate functions: `rollToBusinessDay` and `rollAtbPetitionDay`.
11. **ATB postmark.** A document mailed by US Mail is filed on its postmark date (831 CMR 1.11).

### Unresolved: documented assumptions, not invented rules

- **A plain Saturday at the ATB.** 831 CMR 1.36 rolls Saturdays, but only for periods "prescribed or allowed by these Rules"; c. 4 s. 9 does not name Saturday. Donna keeps the Saturday as the last day, the earlier reading. A USPS postmark that day is timely under 1.11.
- **Suffolk days at the ATB.** The Board sits in Boston but is a statewide tribunal. Whether Suffolk's legal holidays extend a petition period is not settled by any source read, so they are not applied to the ATB date (the earlier date).
- **Thanksgiving** is named without a date; the fourth Thursday is used.
- **The 5:00 pm cut-off** is kept only as the in-person cut-off (office hours). No source makes it a filing rule.
- **Emergency closures** (s. 57C) cannot be known in advance.
- **Written extension of the assessors' 3 months** (s. 64) is not modelled.
- **A decision dated after the deemed denial** is counted from the deemed denial, the earlier date.
- **How late an actual bill can be.** A bill mailed after the fiscal year ends is outside the rule as implemented (`undetermined`). This is why a passed presumed deadline is never stated as a final bar.

## 4. Corrections (rounds 1 and 2)

- `src/lib/holidays.ts`:
  - The c. 4 s. 7 holidays, with Suffolk County's two days counted for Boston (`bostonClosedReason`, round 2).
  - A separate ATB rule (`atbRollReason`, `isStatewideBusinessDay`, round 2).
- `src/lib/deadline.ts`:
  - `filingDeadlineForFiscalYear` applies s. 57C, with `basis` and `rolledPast`, and abstains on contradictory bill facts.
  - `filingWindow` and `documentDeadline` keep a year's own deadline separate from the next opportunity.
  - `appealTimeline`:
    - counts from the decision date;
    - a decision after the deemed denial counts from the deemed denial;
    - a decision before filing withholds the appeal date;
    - the petition day is rolled by `rollAtbPetitionDay`, and `atbPetitionNominal` keeps the unadjusted date (round 2).
  - `reportedDenialArithmetic` is the contract's receipt-counted arithmetic, shared by the registry and C-02 (round 2).
  - Every entry point validates its input.
- `src/lib/legal.ts`:
  - Sources, the late-bill constants and the postmark rule.
  - `PRESUMED_DEADLINE_NOTE` and `PASSED_PRESUMED_NOTE` (round 2): the stated unknown-bill presumption.
- `src/lib/caseTrack.ts` (round 2):
  - Versioned storage with migration (section 6).
  - `caseTimeline`, one decision context for every surface.
  - `appealCalendarEvents` and `atbWithheldReason`, shared by Track and the Deadline console.
  - `caseStatus` uses the case's own fiscal year before filing.
- Documents (`caseSummary.ts`, `packet.ts`, `referral.ts`):
  - The subject year's own deadline, labelled the ordinary deadline.
  - The presumption stated.
  - A passed presumed deadline described as passed only under that presumption, with the next year named as another year's.
- Consoles:
  - **Deadline:** uses the shared decision context, so it agrees with Track, and the copied details and calendar file come from that same context. The fiscal-year mismatch warning is now conditional.
  - **File:** the warning no longer says an application "can no longer be accepted".
  - **Track:** prompts for the decision date when a migrated arrival date exists, and labels the new stages.
- Agent runtime:
  - The deadline and documents adapters use the core.
  - `appealTimeline` keeps every reported denial (round 2 reverses round 1's omission).
  - C-02 (`c02-0.2.0`) recomputes with the core, and refuses **both** milestones on a timeline that carries a reported denial (round 2).

## 5. Methodology

- **Conservative direction.** Where the facts are uncertain, the earliest defensible date is shown, or none at all.
- **Abstain, do not guess.** Contradictory facts, unknown decision dates and unusable stored fiscal years give no date and a request for the missing fact.
- **Civil days in Boston.** `CalendarDay` values; "today" and the 5 pm instant in `America/New_York`. Tests run under `TZ=UTC` and `TZ=America/New_York`.
- **Source-backed tests.** Expected values are worked by hand from the cited section.

## 6. Saved-case migration (round 2)

- **Version 1** (`donna.case.v1`, an array) stored the day a decision **arrived** as `decidedOn`.
- **Version 2** (`donna.case.v2`, `{ version: 2, cases }`) stores:
  - the **decision date printed on the notice** in `decidedOn`;
  - the arrival date in `decisionReceivedOn`.

How a read works:
1. Version 2 is read first and is authoritative.
2. A version 1 case whose property has no version 2 case is migrated:
   - `decidedOn` moves to `decisionReceivedOn`;
   - `decidedOn` becomes null;
   - every other field is kept, after field-by-field validation. Invalid dates become null, a bad fiscal year becomes null, and entries without a parcel id are dropped.
3. The merged list is written to version 2 when storage allows. When it does not, the migration still applies in memory.
4. The version 1 key is never modified, except that "Forget this case" removes the property from it too.

Behaviour:
- **Idempotent.** A second read migrates nothing and writes nothing, and migrating a migrated record changes nothing.
- **A migrated denial with no decision date** gives `decision-details-needed`. No appeal date is shown on any surface. Track asks for the date printed on the notice and shows the recorded arrival date. The case is marked urgent, because the clock is already running.
- **Once the owner enters the decision date,** the appeal runs from it. A decision dated after its arrival is `inconsistent`, and no date is shown.

The migration is local to the browser. Contract 0.2 is not affected.

## 7. Tests

| File | Covers |
| --- | --- |
| `src/lib/__tests__/deadline-rules.test.ts` (47) | Holidays including Suffolk; FY2025–FY2032 deadlines; the late-bill rule, including the Bunker Hill roll; bill-date abstention; windows; Boston time; postmark; decision before or after the deemed denial; the ATB roll (Sunday, observed holiday, plain Saturday kept, Saturday holiday, consecutive closed days, Friday holiday, Suffolk not applied, deemed-denial date never rolled); invalid input |
| `src/lib/__tests__/caseTrack-migration.test.ts` (21) | Migration, idempotence, blocked storage, malformed storage, missing dates, confirmed and inconsistent decision dates; agreement across Track, Deadline HTML, copied details and calendar events; current, expired, historical, upcoming and unknown fiscal years; the File warning |
| `src/lib/__tests__/packet.test.ts` | Summary, packet and referral separately, for an expired and a current year |
| `src/lib/__tests__/deadline.test.ts`, `caseTrack.test.ts` | Two pre-existing assertions of 2027-07-05 (an observed holiday) corrected to 2027-07-06 |
| `server/registry/adapters/tools.test.ts` | A late-received notice is kept; agent and core agree across eight dates |
| `server/verification/deterministic.test.ts` | Both milestones refused with a reported denial; the ATB roll recomputed and the unadjusted holiday refused |
| `server/integration/deadline-publication.test.ts` (4) | Real registry, C-02 and publication coordinator: no notice publishes 2027-07-20; a notice before or after the deemed denial publishes neither milestone; round 1's 2027-07-20 is refused |

## 8. Limitations

- **The agent cannot use the bill.** Contract 0.2 lets the deadline tool state only the presumed date (`confirm-date-on-bill`). A historical `timing: 'passed'` cannot express "passed under the presumption" (D-1).
- **The manual app has no input for the bill's dates.** Every surface states the presumption instead.
- **With a reported denial, the agent publishes no appeal milestone.** Contract 0.2 has no decision-date statement (D-2).
- **Pre-A-03 records** are migrated safely, but still need the owner to supply the decision date.
- Plain Saturdays and Suffolk days at the ATB, emergency closures, written extensions and the Thanksgiving proclamation remain as stated in section 3.

## 9. Contract and frontend dependencies (proposals only; not implemented)

- **D-1, bill basis (contract issues C-2 and C-5).**
  - Let `nextFilingDeadline` cite a `bill-due-date` statement, and add a `basis` field.
  - Add a statement topic for the bill's mailing date.
  - Make `holidays-not-modelled` optional.
  - Let a passed presumed deadline say so.
- **D-2, decision date (C-4).**
  - Add a decision-date statement (the date on the notice, s. 63), distinct from `written-denial-on` (received).
  - With it, the registry could compute the true petition date, and C-02 could verify it.
- **D-3, late decision (C-1).** Allow a timeline to carry a written denial it does not count from.
- **Frontend.**
  - Optional bill-date inputs for the Deadline console.
  - `ToolPage.tsx` was not changed: Track takes the fiscal year from `subject.fy`, which it already receives.
  - Mridhul's branches were not touched.
