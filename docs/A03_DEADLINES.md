# A-03 — Filing deadline and eligibility timeline hardening

Checked 2026-12-04 (`DEADLINE_FACTS_CHECKED` in `src/lib/legal.ts`). Baseline
`da134d1`. Shared contract 0.2 is unchanged: no wire format or schema was edited.

## 1. Deficiencies found

| # | Deficiency | Effect on a homeowner |
| --- | --- | --- |
| D1 | **Retroactive deadline.** The manual app computed `nextFilingDeadline(today)` and printed it beside the subject's figures. With FY2026 data on 2026-12-04, the case summary said "Fiscal year: 2026 … Filing deadline: February 1, 2027", the evidence packet and reviewer referral did the same, and Form 128 was filled for FY2026. FY2026's deadline was 2026-02-02 and had passed. | The owner is told they can still file against an expired year's value. That application is wasted. |
| D2 | **February 1 everywhere.** There was no rule for an actual bill mailed after December 31, which G.L. c. 59 s. 57C makes due on May 1 or 30 days after mailing, whichever is later. | Safe in direction (the presumed date is the earliest), but such an owner was never told the year might still be open. |
| D3 | **"Weekend or holiday" was only weekend.** `rollToBusinessDay` skipped Saturday and Sunday only. | No effect on February 1 (section 4), but it would mis-state any bill-based date. |
| D4 | **5:00 pm treated as the legal deadline.** At 5:00 pm on the deadline day the console said the deadline "has passed". The statute says "on or before" the day, and Form 128 makes a USPS postmark on the day timely. | An owner who could still mail the application that evening was told it was too late. |
| D5 | **Appeal clock counted from the receipt date.** `CaseRecord.decidedOn` was "the date a written decision was received", and the agent's `written-denial-on` statement is the same. G.L. c. 59 s. 65 counts from the *date of the decision*. A decision dated *after* the deemed-denial date also restarted the clock. | Both can show an Appellate Tax Board date **later than the true one**. The limit is jurisdictional. |
| D6 | **No input validation.** An impossible `CalendarDay` (2027-02-30) or fiscal year was accepted and silently normalised by `Date.UTC`. | A wrong date, with no warning. |
| D7 | **Duplicated rule.** The documents adapter and the C-02 verifier each re-implemented "February 1, rolled" instead of calling the core. | A later fix in one place would make the agent and the verifier disagree. |

## 2. Sources

| Source | URL / location | Status |
| --- | --- | --- |
| G.L. c. 59 s. 59 (abatement deadline) | https://malegislature.gov/Laws/GeneralLaws/PartI/TitleIX/Chapter59/Section59 | Read |
| G.L. c. 59 s. 57C (quarterly due dates; late bills; closed-day roll) | https://malegislature.gov/Laws/GeneralLaws/PartI/TitleIX/Chapter59/Section57C | Read |
| G.L. c. 4 s. 7 cl. 18 (legal holidays) | https://malegislature.gov/Laws/GeneralLaws/PartI/TitleI/Chapter4/Section7 | Read |
| G.L. c. 4 s. 9 (Sunday or holiday) | https://malegislature.gov/Laws/GeneralLaws/PartI/TitleI/Chapter4/Section9 | Read |
| G.L. c. 59 ss. 63, 64, 65 (notice, deemed denial, ATB appeal) | https://malegislature.gov/Laws/GeneralLaws/PartI/TitleIX/Chapter59/Section63 (and 64, 65) | Read |
| State Tax Form 128 and its instructions | `public/forms/form128.pdf` in this repository | Read |
| Boston: how to file an abatement | https://www.boston.gov/departments/assessing/how-file-real-estate-tax-abatement | Read |
| Boston Assessing calendar | https://www.boston.gov/departments/assessing/assessing-calendar | Read |
| DOR Taxpayer's Guide / Assessors' Guide ch. 6; IGR/LFO 2019-2; mass.gov Form 128 page | mass.gov | **Unavailable**: HTTP 403 to automated clients. Not used, and no claim rests on them. |

## 3. Rules: confirmed and unresolved

### Confirmed (quoted in `src/lib/legal.ts`)

1. **Deadline.** The application must be filed "on or before the last day for payment, without incurring interest … of the first installment of the actual tax bill issued upon the establishment of the tax rate for the fiscal year" (s. 59). Boston is a quarterly community (Assessing calendar), so under s. 57C that installment is due **February 1**.
2. **Late actual bill.** If actual bills "are not mailed by December 31", the actual-bill balance is due "on May 1, or 30 days after the date of mailing, whichever is later" (s. 57C). The deadline moves with it.
3. **Closed days.** A s. 57C due date on a "Saturday, Sunday or legal holiday" (or an emergency closure) may be paid on the next day a municipal office is open. G.L. c. 4 s. 9 says the same for Sundays and legal holidays.
4. **Legal holidays** are those of c. 4 s. 7 cl. 18. Fixed-date holidays move to Monday only when they fall on a **Sunday**.
5. **Suffolk-only holidays** (Evacuation Day, Bunker Hill Day): the same clause requires offices in Suffolk County to be "open for business". These days are **not** treated as closed.
6. **No extension.** Form 128: the deadline "CANNOT BE EXTENDED OR WAIVED". Boston: applications are accepted only after the third-quarter bill, and only for the current fiscal year.
7. **Timely filing.** Form 128: filed on time if *received* by the deadline, or mailed by US Mail, first class, with a **USPS postmark** on or before it. A private courier's mark does not count.
8. **Fiscal year.** FY*n* runs July 1 (*n*−1) to June 30 (*n*), valued as of January 1 (*n*−1). Its ordinary deadline is in February of *n*.
9. **After filing.** If the assessors do not act within 3 months of filing, the application is deemed denied (s. 64), unless the applicant agrees **in writing** to extend. The ATB petition is due within 3 months of the **date of the decision**, or of the deemed denial (s. 65; Form 128: "within 3 months of the date the assessors acted"). The notice states the decision date (s. 63).

### Unresolved: documented assumptions, not invented rules

- **Thanksgiving** is named in the statute without a date. The fourth Thursday is used.
- **The 5:00 pm cut-off.** No source states it as a filing rule. It is kept as the **in-person** cut-off because City Hall's Assessing office closes at 5 pm. The legal day ends at midnight Boston time for a USPS postmark.
- **Emergency closures** (s. 57C) cannot be known in advance. They are not modelled, and the bill and the city govern.
- **Written extension of the assessors' 3 months** (s. 64) is not modelled. The Track console tells the owner to see a navigator if they agreed to one.
- **Whether a decision dated after a deemed denial has any effect.** This code always counts from the deemed denial, the earlier and conservative date.

## 4. Corrections

- `src/lib/holidays.ts` (new): the c. 4 s. 7 holidays, a Sunday-only roll, and `closedReason`. Suffolk days are listed but not closed.
- `src/lib/deadline.ts`:
  - `rollToBusinessDay` now skips legal holidays too.
  - `filingDeadlineForFiscalYear(fy, bill?)` applies s. 57C and returns `basis` and `rolledPast`.
  - It abstains (`undetermined`) when a mailing date is outside the fiscal year, when a printed due date contradicts s. 57C, or when the two disagree. It never corrects the bill.
  - `filingWindow(fy, today)` keeps a year's own deadline separate from the next opportunity. The next opportunity is always a later fiscal year and never re-opens a passed one.
  - `documentDeadline` is shared by every document builder.
  - `Countdown.postmarkStillTimely` was added.
  - `appealTimeline` counts from the decision date. A decision after the deemed denial is counted from the deemed denial (`decisionAfterDeemedDenial`), and a decision before the filing withholds the ATB date (`inconsistent`).
  - Every entry point validates its days and fiscal year and throws `RangeError`.
- `src/lib/legal.ts`:
  - The sources and constants (`DEADLINE_SOURCES`, `ACTUAL_BILL_*`, `LATE_BILL_*`), plus `LATE_BILL_EXPLANATION` and `POSTMARK_RULE`.
  - The 5 pm constant is re-documented as the in-person cut-off.
- Documents (`caseSummary.ts`, `packet.ts`, `referral.ts`) state the **subject fiscal year's own deadline**. When it has passed, they say so and name the next deadline as belonging to the next fiscal year (fixes D1). Current-year documents add the postmark rule.
- UI (`Deadline.tsx`, `File.tsx`, `Track.tsx`):
  - A warning when the figures' fiscal year has passed.
  - After 5 pm on the day, the postmark message replaces "passed".
  - The roll note says "weekend or legal holiday".
  - The late-bill explanation.
  - The decision-date label and hint, plus warnings for the two timeline flags.
- Agent runtime:
  - The deadline tool and the documents adapter call the core.
  - `appealTimeline` leaves out a written denial dated after the deemed denial.
  - C-02 recomputes with the same core function, and rejects (`unsupported-conclusion`) an ATB petition deadline counted from a `written-denial` statement, because that date is a receipt date (D5). `VERIFIER_VERSION` is now `c02-0.2.0`.

## 5. Methodology

- **Conservative direction.** Where the facts are uncertain, the earliest defensible date is shown. February 1 is the earliest a FY deadline can be, so presuming it is safe, and the owner is always told to confirm the bill. A receipt date, or a decision after the deemed denial, can only push the ATB date later, so neither is counted from.
- **Abstain, do not guess.** Contradictory bill facts give `undetermined`, with no date. No filing date gives no post-filing dates. An impossible input throws.
- **Civil days in Boston.** Dates are `CalendarDay` values with no time zone. "Today" and the 5 pm instant are computed in `America/New_York` with `Intl`, including daylight time. Tests run under `TZ=UTC` and `TZ=America/New_York`.
- **Source-backed tests.** Expected values in `src/lib/__tests__/deadline-rules.test.ts` were worked by hand from the cited section, with weekdays checked independently.

## 6. Tests

| File | Covers |
| --- | --- |
| `src/lib/__tests__/deadline-rules.test.ts` (40) | 2027 holiday list; Sunday-observed Juneteenth; Suffolk days; no holiday on Feb 1–3 or May 1–3, 2000–2100; FY2025–FY2032 deadlines; late-bill rule including Memorial Day and Juneteenth rolls, Bunker Hill, leap February; bill-due-date consistency and abstention; window before, on and after the deadline; fiscal-year transitions; Boston vs UTC "today"; EDT cut-off; postmark after 5 pm; decision before or after the deemed denial; leap-year 3-month clamp; invalid dates and fiscal years |
| `src/lib/__tests__/packet.test.ts` (+3) | Summary, packet and referral for an expired FY state that year's deadline as passed; current FY shows the postmark rule |
| `server/registry/adapters/tools.test.ts` (+2) | A late written denial is left out; agent and core agree across eight dates |
| `server/verification/deterministic.test.ts` (+1) | ATB claim counted from a received denial is rejected; deemed-denial claim still verifies (mutation-checked) |

## 7. Limitations

- The agent cannot use the bill. `nextFilingDeadline` takes no arguments, and its result may carry only filing-deadline and legal-fact evidence, so it stays on the presumed basis with `confirm-date-on-bill`. The core's `bill` parameter is used by no caller yet.
- The manual app has no input for the bill's mailing or due date, so it too shows the presumed date plus the late-bill explanation.
- `CaseRecord.decidedOn` values saved before this change may hold an arrival date. The new label cannot correct stored data.
- Emergency closures, written extensions and the Thanksgiving proclamation are not modelled (section 3).
- `CLAUDE.md` still describes the deadline as rolling "when it falls on a weekend" and a "5:00 pm cut-off". That is true of the in-person filing of a February 1 deadline, but it is incomplete. It was not edited here.

## 8. Contract and frontend dependencies (proposals only; not implemented)

Contract 0.2 is unchanged. These are the minimum changes that would remove the limitations above:

- **D-1, bill basis (contract issues C-2 and C-5).** Let `nextFilingDeadline` cite a `bill-due-date` homeowner statement as an input, and add `basis` (`presumed-february-1 | bill-mailing-date | bill-due-date`) to `FilingDeadlineEvidence`. `holidays-not-modelled` becomes optional, because holidays are now modelled. There is no statement topic for the bill's **mailing** date, and one would be needed for the late-bill rule. Affected: `shared/contracts/evidence.ts`, `tools.ts`, the fixtures, the deadline adapter, C-02 and C-03.
- **D-2, decision date (C-4).** Rename or add a `written-denial-dated` statement (the decision date on the notice, s. 63), distinct from the date received. Until then, C-02 refuses ATB dates counted from a written denial. Affected: `HomeownerStatement`, `AppealTimelineEvidence`, the adapter and C-02.
- **D-3, late decision (C-1).** Allow `AppealTimelineEvidence` to record a written denial that is **not** counted from (dated after the deemed denial), so the evidence can keep it instead of omitting it.
- **Frontend.** The new UI warnings are in consoles that no open frontend branch touches. Optional bill-date inputs for the Deadline console are left to the frontend owner. The calculation (`filingDeadlineForFiscalYear`) is ready and tested.
