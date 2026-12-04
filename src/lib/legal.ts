/**
 * Every legal fact the product relies on, in one place, with its source.
 *
 * Nothing in the UI may state a deadline, a fee, a ground or a procedure that
 * is not derived from this file. Figures that change (fees, exemption amounts)
 * carry the date they were last checked, so a stale number is visible rather
 * than silent.
 *
 * Sources are cited inline and surfaced on the About page.
 */

/** When the facts below were last checked against their sources. */
export const FACTS_CHECKED = '2026-11-15'

/* ------------------------------------------------------------------ *
 * Grounds for abatement
 * ------------------------------------------------------------------ */

export type GroundId =
  | 'overvaluation'
  | 'disproportionate'
  | 'classification'
  | 'exemption'

export interface Ground {
  id: GroundId
  /** The name used on State Tax Form 128. */
  formLabel: string
  /** Plain-language name for the reader. */
  title: string
  /** What the owner has to show. */
  burden: string
  /** What evidence actually carries it. */
  evidence: string
  /**
   * How hard this ground is to win on the public record alone. This is the
   * single most important thing the tool can tell a homeowner, and it is the
   * one most legal-tech tools get wrong.
   */
  difficulty: 'standard' | 'high-bar'
}

export const GROUNDS: Record<GroundId, Ground> = {
  overvaluation: {
    id: 'overvaluation',
    formLabel: 'Overvaluation',
    title: 'The assessment is higher than the property is worth',
    burden:
      'That the assessed value is above fair cash value as of January 1 before the fiscal year began.',
    evidence:
      'Sales of comparable properties close to that January 1, a recent arm’s-length purchase of the property itself, or an appraisal.',
    difficulty: 'standard',
  },
  disproportionate: {
    id: 'disproportionate',
    formLabel: 'Disproportionate assessment',
    title: 'The property is assessed at a higher share of value than others',
    burden:
      'Massachusetts requires proof of an intentional policy or scheme of assessing other properties at a lower percentage of fair cash value. A comparison against a handful of neighbours does not meet it.',
    evidence:
      'Evidence of a widespread, deliberate scheme across a class of property. The Appellate Tax Board rejects claims built only on nearby assessed values.',
    difficulty: 'high-bar',
  },
  classification: {
    id: 'classification',
    formLabel: 'Incorrect usage classification',
    title: 'The property is in the wrong class',
    burden: 'That the property is taxed in the wrong usage class.',
    evidence: 'The actual use of the property, and the class the record assigns it.',
    difficulty: 'standard',
  },
  exemption: {
    id: 'exemption',
    formLabel: 'Other',
    title: 'A statutory exemption was not applied',
    burden: 'That the owner qualifies for an exemption the bill does not reflect.',
    evidence: 'Proof of the qualifying status, filed on the exemption application.',
    difficulty: 'standard',
  },
}

/**
 * Why the disproportionate-assessment ground is a trap for a self-represented
 * homeowner. Shown wherever the tool mentions that ground.
 */
export const DISPROPORTIONATE_WARNING =
  'To win on disproportionate assessment in Massachusetts you must prove the assessors ran an intentional, widespread scheme of under-assessing other properties. The Appellate Tax Board routinely rejects applications that rest on the assessed values of a few nearby homes. An equity comparison can still help persuade a local Board of Assessors, but overvaluation — backed by comparable sales — is the ground a homeowner is far more likely to win on.'

export const CASE_CITATIONS = [
  {
    cite: 'Frost v. Assessors of Burlington, ATB (2007)',
    held:
      'Evidence of the assessed values of a handful of nearby properties fell well short of proving an intentional, widespread scheme.',
    url: 'https://www.mass.gov/doc/james-m-frost-v-board-of-assessors-of-the-town-of-burlington-october-2-2007/download',
  },
  {
    cite: 'Eaton v. Assessors of Acton, ATB (2025)',
    held:
      'The appellant did not establish the requisite intentional scheme, and offered no comparable sales.',
    url: 'https://www.mass.gov/doc/eaton-casey-v-board-of-assessors-of-the-town-of-acton-march-17-2025/download',
  },
  {
    cite: 'Brown v. Assessors of Brookline, 58 Mass. App. Ct. (1997)',
    held:
      'A taxpayer must clear a threshold showing of a deliberate scheme of discriminatory assessment.',
    url: 'https://case-law.vlex.com/vid/brown-v-board-of-889131471',
  },
  {
    cite: 'G.L. c. 59, §§ 63–65; G.L. c. 58A, § 6',
    held:
      'An application not acted on within three months of filing is deemed denied; an appeal runs three months from the decision or the deemed denial.',
    url: 'https://malegislature.gov/laws/generallaws/parti/titleix/chapter59/section64',
  },
] as const

/* ------------------------------------------------------------------ *
 * Deadlines
 * ------------------------------------------------------------------ */

/**
 * When the filing-deadline facts below were last checked against their
 * sources. Kept apart from FACTS_CHECKED because only these were re-verified
 * on this date (A-03); the fees and grounds above were not.
 */
export const DEADLINE_FACTS_CHECKED = '2026-12-04'

/**
 * THE FILING DEADLINE (docs/A03_DEADLINES.md).
 *
 * G.L. c. 59, s. 59: the application is due "on or before the last day for
 * payment, without incurring interest in accordance with the provisions of
 * section fifty-seven or section fifty-seven C, of the first installment of
 * the actual tax bill issued upon the establishment of the tax rate for the
 * fiscal year to which the tax relates". Form 128: "THESE DEADLINES CANNOT BE
 * EXTENDED OR WAIVED BY THE ASSESSORS FOR ANY REASON."
 *
 * Boston collects quarterly under G.L. c. 59, s. 57C (its Assessing Calendar
 * lists quarterly preliminary and actual bills). In a quarterly community:
 *   - the actual bill is due in two installments, February 1 and May 1;
 *   - "In the event that actual tax bills are not mailed by December 31, then
 *     the full balance ... shall be due and payable on May 1, or 30 days after
 *     the date of mailing, whichever is later";
 *   - a payment due date that "occurs on a Saturday, Sunday or legal holiday,
 *     or on a day on which a municipal office is closed ... for a
 *     weather-related or public safety emergency" may be met "on the next day
 *     on which a municipal office is open, without penalty or interest".
 * Because s. 59 ties the abatement deadline to that interest-free payment day,
 * the same roll applies to it. Legal holidays: holidays.ts, which counts
 * Suffolk County's Evacuation Day and Bunker Hill Day, legal holidays "with
 * respect to Suffolk county" (c. 4, s. 7 cl. 18) whose open-office proviso
 * does not remove that status. Emergency closures cannot be known in advance
 * and are never assumed.
 */
export const DEADLINE_SOURCES = {
  abatementDeadline: 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleIX/Chapter59/Section59',
  quarterlyDueDates: 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleIX/Chapter59/Section57C',
  legalHolidays: 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleI/Chapter4/Section7',
  sundayOrHoliday: 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleI/Chapter4/Section9',
  assessorsNotice: 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleIX/Chapter59/Section63',
  deemedDenial: 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleIX/Chapter59/Section64',
  atbAppeal: 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleIX/Chapter59/Section65',
  /** 831 CMR 1.00: 1.11 (postmark rule) and 1.36 (computation of time, for periods the Rules set). */
  atbRules: 'https://www.mass.gov/doc/831-cmr-1-appellate-tax-board-rules-of-practice-and-procedure/download',
  bostonAbatement: 'https://www.boston.gov/departments/assessing/how-file-real-estate-tax-abatement',
  bostonCalendar: 'https://www.boston.gov/departments/assessing/assessing-calendar',
  form128: 'public/forms/form128.pdf (State Tax Form 128, instructions)',
} as const

/** Quarterly community: the first installment of the actual bill is due February 1 (s. 57C). */
export const ACTUAL_BILL_FIRST_INSTALLMENT = { month: 2, day: 1 } as const

/** Actual bills mailed after December 31 of the preceding calendar year are "late" (s. 57C). */
export const ACTUAL_BILL_MAIL_BY = { month: 12, day: 31 } as const

/** A late actual bill is due May 1, or this many days after mailing, whichever is later (s. 57C). */
export const LATE_BILL_DUE = { month: 5, day: 1 } as const
export const LATE_BILL_DAYS_AFTER_MAILING = 30

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const md = (d: { month: number; day: number }) => `${MONTHS[d.month - 1]} ${d.day}`

/** The late-bill rule, in the reader's words, built from the constants above. */
export const LATE_BILL_EXPLANATION =
  `${md(ACTUAL_BILL_FIRST_INSTALLMENT)} assumes your actual (third-quarter) tax bill was mailed by ${md(ACTUAL_BILL_MAIL_BY)}. ` +
  `If it was mailed later, your deadline is later: ${md(LATE_BILL_DUE)} or ${LATE_BILL_DAYS_AFTER_MAILING} days after the bill was mailed, whichever is later. ` +
  'The due date printed on that bill governs.'

/**
 * The assumption behind every deadline Donna states without the owner's bill
 * (deadline.ts basis `presumed-february-1`). Shown wherever such a date is.
 */
export const PRESUMED_DEADLINE_NOTE =
  `This is the ordinary deadline. It presumes the actual (third-quarter) tax bill was mailed by ${md(ACTUAL_BILL_MAIL_BY)}; the due date printed on that bill governs.`

/** What a passed ordinary deadline does and does not establish. */
export const PASSED_PRESUMED_NOTE =
  `That presumes the actual tax bill was mailed by ${md(ACTUAL_BILL_MAIL_BY)}. If it was mailed later, the due date printed on it may still be ahead: a navigator can check whether that year is open.`

/** How a mailed application counts as on time (Form 128), in the reader's words. */
export const POSTMARK_RULE =
  'An application mailed by US Mail, first class postage prepaid, to the assessors is on time if the US Postal Service postmark is dated on or before the deadline. A private courier’s date mark does not count: the application must reach the assessors by the deadline.'

/**
 * The hour Boston's Assessing Department closes on the deadline day, Boston
 * time. Boston lists office hours of "Mondays through Fridays from 9 a.m. -
 * 5 p.m."; the statute itself says only "on or before" the day. It therefore
 * governs IN-PERSON filing only. Form 128: an application is timely if it is
 * "(1) RECEIVED BY THE ASSESSORS ON OR BEFORE THE FILING DEADLINE OR (2) MAILED
 * BY UNITED STATES MAIL, FIRST CLASS POSTAGE PREPAID, TO THE PROPER ADDRESS OF
 * THE ASSESSORS ON OR BEFORE THE FILING DEADLINE AS SHOWN BY A POSTMARK MADE BY
 * THE UNITED STATES POSTAL SERVICE." A private courier's date mark is not that
 * postmark.
 * https://www.boston.gov/departments/assessing/how-file-real-estate-tax-abatement
 */
export const FILING_CUTOFF_HOUR_ET = 17

/** The assessors have three months from filing to act. G.L. c. 59, s. 64. */
export const ASSESSORS_MONTHS = 3

/**
 * Three months to petition the ATB, counted from "the date of the assessors'
 * decision" or from the day the application "is deemed to be denied"
 * (s. 65). It runs from the DECISION date, which s. 63 requires the notice
 * to state, not from the day the notice arrived; counting from arrival can
 * show a later date than the true one. Form 128 says the same: "within 3
 * months of the date the assessors acted on your application, or the date
 * your application was deemed denied".
 *
 * The last day moves when it falls on a Sunday or legal holiday: the period is
 * set by statute, so G.L. c. 4, s. 9 applies ("falls on Sunday or a legal
 * holiday ... the next succeeding business day"). 831 CMR 1.36, which also
 * rolls Saturdays, governs only periods "prescribed or allowed by these
 * Rules", so a plain Saturday is not rolled (holidays.ts `atbRollReason`).
 * A petition mailed by US Mail is filed on its postmark date (831 CMR 1.11).
 */
export const ATB_MONTHS = 3

/**
 * Where the assessors fail to send written notice of their inaction within ten
 * days of the deemed-denial date, the Board may extend the appeal deadline by
 * two months. G.L. c. 59, s. 65C. Never relied on as the operative date.
 */
export const ATB_LATE_NOTICE_EXTENSION_MONTHS = 2

/* ------------------------------------------------------------------ *
 * Appellate Tax Board entry fees
 * ------------------------------------------------------------------ */

/**
 * The entry fee a taxpayer pays is set by the assessed value of the property.
 * The widely repeated "$65 small claims" figure is not a taxpayer fee at all:
 * it is what a municipality pays to transfer an appeal from the informal to
 * the formal procedure.
 *
 * Source: Appellate Tax Board filing fee schedule, checked 2026-11-15.
 * https://www.mass.gov/how-to/local-real-estate-tax-appeals
 */
export const ATB_FEES_SOURCE = 'https://www.mass.gov/how-to/local-real-estate-tax-appeals'

/** The fee a municipality pays to move an appeal to the formal procedure. */
export const ATB_MUNICIPAL_TRANSFER_FEE = 65

export interface AtbFee {
  /** Dollars, or null when the fee is calculated per thousand. */
  amount: number | null
  /** How the figure was arrived at, in the reader's words. */
  basis: string
}

/**
 * The entry fee for an assessed value, per the Board's published schedule.
 * Above $1,000,000 the fee is $0.10 per $1,000 of assessed value, capped at
 * $5,000.
 */
export function atbEntryFee(assessedValue: number | null | undefined): AtbFee {
  if (assessedValue === null || assessedValue === undefined || !Number.isFinite(assessedValue)) {
    return {
      amount: null,
      basis: 'The entry fee depends on your assessed value. See the Board’s fee schedule.',
    }
  }
  if (assessedValue <= 20_000) {
    return { amount: 10, basis: 'Assessed value of $20,000 or less.' }
  }
  if (assessedValue <= 100_000) {
    return { amount: 50, basis: 'Assessed value over $20,000 and up to $100,000.' }
  }
  if (assessedValue < 1_000_000) {
    return { amount: 100, basis: 'Assessed value over $100,000 and under $1,000,000.' }
  }
  const perThousand = Math.round((assessedValue / 1000) * 0.1)
  const capped = Math.min(perThousand, 5000)
  return {
    amount: capped,
    basis:
      capped === 5000
        ? '$0.10 per $1,000 of assessed value, capped at the $5,000 maximum.'
        : '$0.10 per $1,000 of assessed value.',
  }
}

/* ------------------------------------------------------------------ *
 * Official pages
 * ------------------------------------------------------------------ */

export const LINKS = {
  form128: 'https://www.mass.gov/lists/property-tax-forms-and-guides',
  bostonAssessing: 'https://www.boston.gov/departments/assessing',
  bostonAbatements: 'https://www.boston.gov/node/15952506',
  bostonPropertyLookup: 'https://www.boston.gov/departments/assessing/boston-property-lookup',
  residentialExemption: 'https://www.boston.gov/departments/assessing/residential-exemption',
  abatementGuide: 'https://www.sec.state.ma.us/divisions/cis/tax/property-abatement.htm',
  atb: 'https://www.mass.gov/orgs/appellate-tax-board',
  atbFees: ATB_FEES_SOURCE,
  analyzeBoston: 'https://data.boston.gov/dataset/property-assessment',
} as const

/** Where the application is filed. */
export const ASSESSORS_OFFICE = {
  name: 'City of Boston Assessing Department',
  room: 'Room 301, Boston City Hall',
  address: '1 City Hall Square, Boston, MA 02201',
  alsoAt: 'Taxpayer Referral & Assistance Center (TRAC), mezzanine level, City Hall',
  phone: '617-635-4287',
} as const

/** Evidence the assessors actually look for. */
export const EVIDENCE_GUIDANCE =
  '3–5 comparable sales from the last 6–12 months, as close as possible to the January 1 valuation date.'

/** The sentence that must appear on every page. */
export const DISCLAIMER_SHORT =
  'This is legal information, not legal advice. You must still pay your tax bill as billed to keep your right to appeal.'
