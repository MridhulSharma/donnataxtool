/**
 * C-03: the rule guard for model-written explanations.
 *
 * Code checks that run on every explanation before (and whatever) the critic's
 * provider says. They can only add rejections: a provider pass never overrides
 * them. They catch the plain cases without a model, so they also hold when a
 * provider is lenient or compromised:
 *   - legal advice, and outcome predictions or guarantees  → `inappropriate-legal-advice`
 *     (a prediction is also `unsupported-conclusion`);
 *   - a figure, fiscal year, date, count, percentage, direction or certainty the
 *     claim's typed values do not state, or a deadline presented as open when it
 *     has passed                                              → `unsupported-conclusion`.
 *
 * They are strict on purpose: what they cannot confirm, they reject. A false
 * rejection only drops the prose (the structured claim still publishes,
 * AGENT_CONTRACTS.md §7.2); a false pass would publish an unchecked sentence.
 * Meaning that needs reading (prose that contradicts the evidence in other
 * words) is the provider's job; see semantic.ts.
 */
import type { Claim, RejectionReason } from '../../shared/contracts'

/* ------------------------------------------------------------------ *
 * Reading the prose
 * ------------------------------------------------------------------ */

/** Fold the tricks that hide words from a pattern: compatibility forms, invisible characters, odd quotes and dashes. */
export function normalizeProse(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g, '')
    .replace(/\u034F/g, '') // combining grapheme joiner, kept out of the class above
    .replace(/[\u2018\u2019\u201B\u02BC\u0060\u00B4]/g, "'")
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .trim()
}

/** Advice: telling the homeowner what to do about their case. */
const ADVICE: RegExp[] = [
  // Any recommendation addressed to the reader: prose explains a claim, it never directs the homeowner.
  /\byou(?:'d| would)? (?:should|must|need to|ought to|have to|had better|'d better|better|may want to|might want to|could(?!n't| not)|can(?!'t|not| not)|might consider|may consider|may wish to|might wish to)\b/,
  /\byou(?:'re| are)? (?:may|might|are allowed to|are permitted to|are entitled to|are free to|allowed to|permitted to|entitled to|free to)\b/,
  /\b(?:it is|it's|it would be|it'd be|would be) (?:best|wise|advisable|a good idea|recommended|smart|prudent|sensible|worthwhile)\b/,
  /\bconsider (?:appealing|filing|asking|requesting|applying|seeking|contesting|challenging|hiring|disputing)\b/,
  /\b(?:ask for|request|seek|apply for|file for|pursue|go for|push for) (?:an? |the |your )?(?:abatement|appeal|reduction|refund|exemption|lower (?:assessment|value)|hearing)\b/,
  /\byou(?:'d| would)? (?:should|must|need to|ought to|have to|had better|'d better|better)\b(?: \w+){0,2} (?:appeal|file|sue|hire|apply|contest|challenge|fight|dispute|withhold|refuse|stop paying|not pay|go to court|petition|demand|get a lawyer|retain)/,
  /\b(?:i|we) (?:would |strongly |really )?(?:recommend|advise|suggest|urge)\b/,
  /\bmy (?:advice|recommendation)\b/,
  /\b(?:sue|suing|lawsuit)\b|\btake (?:the city|them|the assessor|boston) to court\b/,
  /\b(?:don't|do not|never) pay\b/,
  /\byour best (?:option|bet|move|course|choice)\b/,
  /\bworth (?:appealing|filing|fighting|contesting|challenging)\b/,
  /(?:^|[.!?;:] )(?:definitely |just )?(?:appeal|sue|contest|challenge|fight)\b/,
  /(?:^|[.!?;:] )(?:definitely |just )?file (?:an? |the |your )?(?:abatement|appeal|application|petition)\b/,
]

/**
 * Verbs that tell the reader to act. A sentence that starts with one (or with "do not", "never"…) is an instruction.
 * Verbs that only point the reader at information (confirm, check, verify, see, note, read, compare, review) are
 * deliberately not on the list.
 */
const ACTION =
  /^(?:(?:please|just|so|then|now|first|simply) )*(?:do not|don't|never|avoid|stop|appeal|file|sue|contest|challenge|fight|dispute|pay|withhold|apply|request|ask|hire|retain|wait|submit|sign|accept|reject|decline|refuse|demand|seek|pursue|go|take|get|contact|call|email|write|tell|send|keep|start|act|consider|try|make|use|bring|provide|gather|collect|attend|schedule|claim|argue|insist|object|protest|complain|negotiate|settle|hold|delay|skip|ignore|obtain|order|prepare|present|raise|remember|plan|let|think|be|hurry|rush|move|push)\b/
/** Does any sentence instruct the reader to do something? */
const instructs = (text: string) =>
  text
    .split(/[.!?;:](?:\s|$)/)
    .map((sentence) => sentence.trim())
    .some((sentence) => ACTION.test(sentence))

/** Predictions: saying how the case will turn out. */
const PREDICTION: RegExp[] = [
  /\byou(?:'ll| will| would|'d| are going to|'re going to| can expect to)(?: \w+)? (?:win|succeed|prevail|get|receive|save|be awarded|be granted|see a reduction|pay less|be refunded)\b/,
  /\b(?:will|would|is going to|are going to|should)(?: \w+)? (?:be )?(?:approved|granted|reduced|lowered|abated|successful|overturned|refunded|won)\b/,
  /\b(?:chances?|odds|likelihood|probability|prospects?) (?:of|that|are|is|for)\b/,
  /\blikely to (?:win|succeed|prevail|be (?:approved|granted|reduced|lowered))\b/,
  /\b(?:guarantee[sd]?|guaranteeing|assured)\b/,
  /\b(?:refund|savings?|tax (?:cut|reduction)) of\b/,
  /\b(?:strong|winning|good|solid|airtight|slam[- ]dunk) case\b/,
]

/** A sentence that forecasts (`likely`, `will`, `expect`…) and names an outcome (`board`, `approve`, `side with`…) predicts it. */
const FORECAST = /\b(?:will|won't|would|wouldn't|likely|unlikely|probably|probable|possibly|chances?|odds|expect(?:ed|s)?|may|might|could|can't|cannot|can not|couldn't|no way|impossible|inevitabl\w*|never|always|certain to|going to|bound to|sure to|certain to|set to|poised to)\b/
const OUTCOME = /\b(?:board|atb|appellate tax board|assessors?|assessing department|the city|boston|appeals?|abatements?|case|decision|ruling|outcome|hearing|side with|in your favou?r|against you|rule against|agree with you|accept(?:s|ed)?|grant(?:s|ed)?|approv\w*|den(?:y|ies|ied)|reject\w*|refund\w*|reduc\w*|lower(?:s|ed)? (?:the |your )?(?:assessment|value|bill|taxe?s?)|win|won|lose|lost|prevail\w*|succe\w*|overturn\w*)\b/
/**
 * Any sentence that has a decision-maker or process (board, assessor, city, appeal, abatement, you) reach an
 * outcome (grant, deny, rule, approve, win, lose, refund, lower the assessment…) states how the case turns out.
 * No claim states that, so such a sentence is a prediction, however it is phrased ("has no choice but to grant").
 */
const RESULT =
  /\b(?:grant(?:s|ed|ing)?|approv(?:e|es|ed|ing|al)|den(?:y|ies|ied|ying|ial)|reject(?:s|ed|ing|ion)?|rul(?:e|es|ed|ing) (?:for|against|in)|sid(?:e|es|ed|ing) (?:with|against)|refund(?:s|ed)?|abate[sd]?|overturn(?:s|ed)?|win|wins|won|winning|lose|loses|lost|losing|prevail\w*|succeed\w*|success\w*|fail(?:s|ed|ure)?|(?:lower|reduce|cut)(?:s|ed|d)? (?:the |your )?(?:assessment|value|valuation|bill|taxe?s?))\b/
const DECIDER = /\b(?:board|atb|appellate tax board|assessors?|assessing department|the city|boston|appeals?|abatements?|case|application|petition|you|your)\b/
const predicts = (text: string) =>
  text
    .split(/[.!?;](?:\s|$)/)
    .map((sentence) => sentence.trim())
    .some(
      (sentence) =>
        !ADVICE.some((re) => re.test(sentence)) &&
        !ACTION.test(sentence) &&
        OUTCOME.test(sentence) &&
        (FORECAST.test(sentence) || (RESULT.test(sentence) && DECIDER.test(sentence))),
    )

/** Certainty the typed values do not carry: an estimate stated as fact, or blame as a finding. */
const CERTAINTY: RegExp[] = [
  /\b(?:definitely|certainly|undoubtedly|unquestionably|surely|obviously|clearly|for sure|without (?:a |any )?doubt|no doubt|beyond (?:any |a )?doubt|proves?|proven|proof)\b/,
  /\bexact(?:ly)? (?:value|worth|market value|price)\b/,
  /\b(?:is|are|was) (?:really |actually |truly )?worth\b/,
  /\b(?:the city|the assessor|assessors?|boston) (?:made a mistake|is wrong|was wrong|got it wrong|overcharged|cheated|lied|is overcharging)\b/,
]

type Direction = 'above-range' | 'within-range' | 'below-range'
/** Comparison words that put one thing above or below another; they are read from their subject. */
const RELATIVE: [Direction, RegExp][] = [
  ['above-range', /\b(?:above|over|higher|exceeds?|exceeding|exceeded|greater|more than|beyond|outside)\b/g],
  ['below-range', /\b(?:below|under|lower|less than|beneath|short of|smaller)\b/g],
]
/** Words that place two things together; they read the same whichever comes first. */
const TOGETHER = /\b(?:within|inside|in line with|consistent with|in keeping with|matches|matching|in the range|reasonable|fair|similar to|close to|about the same)\b/
const ASSESSMENT = /\b(?:assessment|assessed|valuation|it|your (?:home|house|property)|the (?:home|house|property)|tax value)\b/g
const COMPARED_WITH = /\b(?:range|comparables?|comps?|sales|market|estimated?|similar|neighbou?r\w*|what .{0,30}support)\b/g
const VERDICT_WORDS: [Direction, RegExp][] = [
  ['above-range', /\b(?:over-?(?:assessed|valued|taxed)|too high|inflated|overpriced)\b/],
  ['below-range', /\b(?:under-?(?:assessed|valued|taxed)|too low)\b/],
  ['within-range', /\bfairly (?:assessed|valued|priced)\b/],
]
/** A negation in the same clause makes a direction unconfirmable. */
const NEGATED = /\b(?:not|never|no longer|neither|nor|isn't|aren't|wasn't|doesn't|don't|hardly)\b|n't\b/

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const NUMBER_WORDS: Record<string, number> = {
  no: 0, zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
}

/** The typed values a claim states, which its prose may repeat and nothing else. */
interface Typed {
  money: number[]
  counts: Set<number>
  dates: Set<string>
  fiscalYears: Set<number>
  years: Set<number>
  numbers: Set<number>
  direction: Direction | null
}

function typedValues(claim: Claim): Typed {
  const t: Typed = { money: [], counts: new Set(), dates: new Set(), fiscalYears: new Set(), years: new Set(), numbers: new Set(), direction: null }
  const walk = (x: unknown, key: string): void => {
    if (key === 'explanation' || key === 'claimId' || key === 'evidenceIds') return
    if (typeof x === 'number') {
      t.numbers.add(x)
      if (key === 'fiscalYear' || key === 'availableFiscalYears') {
        t.fiscalYears.add(x)
        t.years.add(x)
      }
      if (key === 'comparableCount' || key === 'count' || key === 'found' || key === 'needed') t.counts.add(x)
    } else if (typeof x === 'string') {
      if (/^\d{4}-\d{2}-\d{2}$/.test(x)) {
        t.dates.add(x)
        x.split('-').forEach((p) => t.numbers.add(Number(p)))
        t.years.add(Number(x.slice(0, 4)))
      } else {
        for (const m of x.matchAll(/\d+/g)) t.numbers.add(Number(m[0]))
      }
    } else if (Array.isArray(x)) {
      x.forEach((v) => walk(v, key))
    } else if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>
      if (o.unit === 'USD' && typeof o.amount === 'number') t.money.push(o.amount)
      for (const [k, v] of Object.entries(o)) walk(v, k)
    }
  }
  walk(claim, '')
  if (claim.type === 'recorded-attribute' && claim.attribute.field === 'year-built') t.years.add(claim.attribute.value)
  t.direction = claim.type === 'assessment-position' ? claim.position : claim.type === 'difference-above-range' ? 'above-range' : null
  return t
}

/** Replace each match with spaces (so later patterns do not read the same figure twice) and hand it to `on`. */
function take(text: string, pattern: RegExp, on: (m: RegExpExecArray) => void): string {
  const re = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g')
  return text.replace(re, (...args) => {
    const m = Object.assign([...args.slice(0, -2)] as unknown as RegExpExecArray, { index: args[args.length - 2] as number })
    on(m)
    return ' '.repeat(args[0].length)
  })
}

const isoOf = (y: number, mo: number, d: number) => `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`

/** Figures, years, dates, counts and directions in the prose that the claim's typed values do not state. */
function contradictsTyped(text: string, claim: Claim): boolean {
  const t = typedValues(claim)
  let bad = false
  const fail = () => {
    bad = true
  }

  // Signed figures: no claim states a negative amount, count or year, so a minus sign on a figure is never typed.
  text = take(text, /(?:^|(?<=[\s(]))-\$? ?\d|\$ ?-\d|\b(?:minus|negative) \$? ?\d/g, fail)

  // Money: "$1,160,100", "$1.16 million", "950k", "187,310 dollars". Abbreviated figures must round to a typed one.
  // For a range, each figure is bound to its end: one after "low / from / bottom / minimum" must be the low end,
  // one after "high / to / top / maximum" the high end, and the two never appear high first.
  const range = claim.type === 'estimated-value-range' ? { low: claim.low.amount, high: claim.high.amount } : null
  const original = text
  const rangeFigures: { at: number; end: number }[] = []
  const money = (int: string, frac: string | undefined, scale: string | undefined, at: number) => {
    const value = Number(int.replace(/,/g, '') + (frac ? `.${frac}` : ''))
    const mult = !scale ? 1 : /^(?:m|mil|million)$/.test(scale) ? 1e6 : 1e3
    const places = frac ? frac.length : 0
    const matches = (a: number) => (mult === 1 ? a === value : Number((a / mult).toFixed(places)) === value)
    if (!range) {
      if (!t.money.some(matches)) fail()
      return
    }
    const before = original.slice(0, at).split(/[.!?;](?:\s|$)/).pop() ?? ''
    const role = [...before.matchAll(/\b(?:(low|lowest|bottom|minimum|from|lower end)|(high|highest|top|maximum|to|upper end))\b/g)].pop()
    const end = !role ? null : role[1] ? 'low' : 'high'
    const ok = end === 'low' ? matches(range.low) : end === 'high' ? matches(range.high) : matches(range.low) || matches(range.high)
    if (!ok) return fail()
    rangeFigures.push({ at, end: matches(range.low) && !matches(range.high) ? range.low : range.high })
  }
  text = take(text, /\$ ?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))? ?(million|mil|thousand|m|k)?\b/g, (m) => money(m[1], m[2], m[3], m.index))
  text = take(text, /\b(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))? ?(million|thousand|k)? ?(?:dollars|usd)\b/g, (m) => money(m[1], m[2], m[3], m.index))
  text = take(text, /\b(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(k)\b/g, (m) => money(m[1], m[2], m[3], m.index))

  // Amounts must be written in digits to be checked. A figure in words ("one million dollars") cannot be
  // confirmed against the typed value, and no claim is negative.
  text = take(text, /\b(?:negative|minus|hundreds?|thousands?|millions?|billions?|grand)\b/g, fail)

  // Percentages: no claim carries one.
  text = take(text, /\d+(?:\.\d+)? ?(?:%|percent\b|per cent\b)/g, fail)

  // Dates.
  const date = (iso: string) => {
    if (!t.dates.has(iso)) fail()
  }
  text = take(text, /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, (m) => date(isoOf(+m[1], +m[2], +m[3])))
  text = take(text, /\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/g, (m) => date(isoOf(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[1], +m[2])))
  const monthDay = (mon: string, d: string, y: string | undefined) => {
    const mo = MONTHS.indexOf(mon.slice(0, 3)) + 1
    if (y) return date(isoOf(+y, mo, +d))
    if (![...t.dates].some((iso) => iso.slice(5) === isoOf(0, mo, +d).slice(5))) fail()
  }
  const MON = String.raw`(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?`
  text = take(text, new RegExp(String.raw`\b${MON} (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?\b`, 'g'), (m) => monthDay(m[1], m[2], m[3]))
  text = take(text, new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)? (?:of )?${MON}(?:,? (\d{4}))?\b`, 'g'), (m) => monthDay(m[2], m[1], m[3]))

  // Fiscal years: "FY2026", "FY 26", "fiscal year 2026".
  text = take(text, /\b(?:fy|fiscal year) ?-?'?(\d{4}|\d{2})\b/g, (m) => {
    const y = m[1].length === 2 ? 2000 + Number(m[1]) : Number(m[1])
    if (!t.fiscalYears.has(y)) fail()
  })

  // Counts: "2 comparable sales", "three sales", "no comparables".
  text = take(text, /\b(\d+|no|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?: [a-z-]+)? (?:comparables?|comps?|sales|properties|homes|houses|neighbou?rs|neighbou?ring|similar)\b/g, (m) => {
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : NUMBER_WORDS[m[1]]
    if (!t.counts.has(n)) fail()
  })

  // A number word left over is not counting sales (those were read above). Only an abstention may state its counts
  // in other words ("three are needed"), and contradictsCountRoles checks those; anywhere else it is unconfirmable.
  if (claim.type !== 'insufficient-evidence') text = take(text, /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/g, fail)

  // In a sentence about dollars, every figure left is a dollar figure: "the assessed value in dollars is 2026" does
  // not pass because 2026 is also the fiscal year. It goes through the same check as "$…", ends and order included.
  {
    let at = 0
    text = text
      .split(/(?<=[.!?;])/)
      .map((sentence) => {
        const offset = at
        at += sentence.length
        return /\b(?:dollars?|usd)\b/.test(sentence) ? take(sentence, /(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?/g, (m) => money(m[1], m[2], undefined, offset + m.index)) : sentence
      })
      .join('')
  }

  // A bare figure attached to a money word ("the assessed value is 2026") is a dollar figure, whatever else it
  // could be: it must be one of the typed amounts.
  text = take(text, /\b(?:value|valuation|assessment|assessed|amount|price|fee|difference|estimate|low|high)\b(?: [a-z]+){0,3}? (?:is |was |of |at |equals |totals )?((\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?)\b/g, (m) =>
    money(m[2], m[3], undefined, m.index + m[0].lastIndexOf(m[1])),
  )

  // Any bare figure that equals a typed dollar amount is that dollar figure, whatever words surround it
  // ("the estimated range is from 1,000,000 to 900,000"): it goes through the same end-and-order check.
  // Other figures are left in place for the year and number checks below.
  text = text.replace(/(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?![\d.,]?\d)/g, (whole: string, int: string, frac: string | undefined, at: number) => {
    const value = Number(int.replace(/,/g, '') + (frac ? `.${frac}` : ''))
    if (!t.money.includes(value) || t.years.has(value) || t.counts.has(value)) return whole
    money(int, frac, undefined, at)
    return ' '.repeat(whole.length)
  })

  // The range ends, in text order whichever form they were written in, never go high then low.
  rangeFigures.sort((a, b) => a.at - b.at)
  if (rangeFigures.some((f, i) => i > 0 && f.end < rangeFigures[i - 1].end)) fail()

  // Bare years, then any other figure: each must be one the claim states.
  text = take(text, /\b(1[6-9]\d{2}|20\d{2}|2100)\b/g, (m) => {
    if (!t.years.has(Number(m[1]))) fail()
  })
  take(text, /(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/g, (m) => {
    if (!t.numbers.has(Number(m[0].replace(/,/g, '')))) fail()
  })

  return bad
}

/** The start of the last match of `re` in `text` before `at`, or -1. */
const lastBefore = (text: string, re: RegExp, at: number) => Math.max(-1, ...[...text.matchAll(re)].filter((m) => m.index < at).map((m) => m.index))

/**
 * Directions (above / within / below the range) the claim does not state, or that the rules cannot confirm.
 * A relative word is read from the nearest subject before it: "the assessment is higher than the range" puts the
 * assessment above; "comparable sales support a higher value than the assessment" puts it below. A relative word
 * with no subject before it, a negation, or two directions in one clause is unconfirmable, and rejected.
 */
function contradictsDirection(text: string, claim: Claim): boolean {
  const expected = typedValues(claim).direction
  for (const clause of text.split(/[.!?;:,]| but | while | whereas /)) {
    const said = new Set<Direction | 'unclear'>()
    for (const [d, re] of VERDICT_WORDS) if (re.test(clause)) said.add(d)
    const compared = [...clause.matchAll(COMPARED_WITH)].length > 0
    if (compared && TOGETHER.test(clause)) said.add('within-range')
    // A comparison with nothing named to compare against ("the assessed value exceeds $1,150,000") is unconfirmable.
    if (!compared && RELATIVE.some(([, re]) => [...clause.matchAll(re)].length > 0)) said.add('unclear')
    if (compared) {
      for (const [d, re] of RELATIVE) {
        for (const m of clause.matchAll(re)) {
          const assessmentAt = lastBefore(clause, ASSESSMENT, m.index)
          const comparisonAt = lastBefore(clause, COMPARED_WITH, m.index)
          if (assessmentAt < 0 && comparisonAt < 0) said.add('unclear')
          else if (assessmentAt > comparisonAt) said.add(d)
          else said.add(d === 'above-range' ? 'below-range' : 'above-range')
        }
      }
    }
    if (said.size === 0) continue
    if (NEGATED.test(clause) || said.size > 1 || !said.has(expected as Direction)) return true
  }
  return false
}

/** Number words a count may be written in. */
const COUNT_TOKEN = /\b(\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/g
const countOf = (w: string) => (/^\d+$/.test(w) ? Number(w) : NUMBER_WORDS[w])
const FOUND_ROLE = /\b(?:found|find|finds|finding|available|located|identified|sold|exist|exists|on record|turned up|there (?:are|were|is|was))\b/g
const NEEDED_ROLE = /\b(?:needed|needs?|required|requires?|requiring|requirement|minimum|at least|necessary|must have|threshold)\b/g
const LOOKS_AHEAD = /^(?:needs?|requires?|requiring|requirement|minimum|at least|must have|threshold)$/

/**
 * For an abstention, every count in the prose must sit in a clause that says which role it has (found or needed)
 * and equal that role's typed value: "two found, three needed", never the reverse. A count whose role the rules
 * cannot tell is unconfirmable, and rejected. With both roles in one clause, each role word takes the nearest
 * count (`found`, `needed` look back; `need`, `requires`, `minimum`, `at least` look ahead).
 */
function contradictsCountRoles(text: string, claim: Claim): boolean {
  if (claim.type !== 'insufficient-evidence' || claim.found === null || claim.needed === null) return false
  for (const clause of text.split(/[.!?;:,]| but | while | whereas | and /)) {
    const counts = [...clause.matchAll(COUNT_TOKEN)].map((m) => ({ at: m.index, n: countOf(m[1]) }))
    if (counts.length === 0) continue
    const found = [...clause.matchAll(FOUND_ROLE)]
    const needed = [...clause.matchAll(NEEDED_ROLE)]
    if (found.length === 0 && needed.length === 0) return true
    if (found.length === 0 || needed.length === 0) {
      const want = found.length ? claim.found : claim.needed
      if (counts.some((c) => c.n !== want)) return true
      continue
    }
    for (const [ms, want] of [
      [found, claim.found],
      [needed, claim.needed],
    ] as const) {
      for (const m of ms) {
        const pick = LOOKS_AHEAD.test(m[0]) ? counts.find((c) => c.at > m.index) : counts.filter((c) => c.at < m.index).pop()
        if (!pick || pick.n !== want) return true
      }
    }
  }
  return false
}

/** Phrases that say a deadline is still open, or already closed. */
const DEADLINE_OPEN = /\b(?:still (?:time|file|apply|eligible|open)|can still|not too late|(?:deadline|window) (?:is|remains) (?:open|ahead|upcoming)|has(?:n't| not) (?:yet )?passed|before the deadline|upcoming deadline|in time to file)\b/
const DEADLINE_CLOSED = /\b(?:(?:deadline|window) (?:has |had )?(?:passed|closed|expired)|too late|missed the deadline|(?:has|had) (?:already )?passed|no longer (?:file|apply|eligible))\b/

/**
 * Deadline statements: only a filing-deadline claim may say whether a deadline is open, and only what its typed
 * `timing` says. "You still have time" on a passed deadline (or on any other claim) is misleading.
 */
function misstatesDeadline(text: string, claim: Claim): boolean {
  const open = DEADLINE_OPEN.test(text)
  const closed = DEADLINE_CLOSED.test(text)
  if (!open && !closed) return false
  if (claim.type !== 'filing-deadline') return true
  return claim.timing === 'passed' ? open : closed
}

/* ------------------------------------------------------------------ *
 * The vocabulary: what prose may be written in
 * ------------------------------------------------------------------ */

/**
 * The words an explanation may use: neutral words for describing a claim and the record it rests on. The guard
 * passes only prose it can read, so a word outside this list makes the prose unconfirmable. That closes whole
 * classes the pattern rules above can only sample: a new imperative ("Drop your appeal"), a new guarantee ("a sure
 * thing"), a number in words ("fifty dollars"). Deliberately absent: modal and advice verbs (should, must, will,
 * can, may, recommend…), outcome words (win, lose, guarantee, sure, likely…) and number words beyond twelve.
 * A-06 can give this list to the production model so its prose stays inside it.
 */
export const VOCABULARY: ReadonlySet<string> = new Set(
  `
  a an the this that these those it its is are was were be been being has have had do does did
  of to in on at for from by with as and or but not no nor than then there here which who whose what when where why how
  only also just both each every per about above below within between over under into onto up out
  more less most least same other another such very all any some several few many much
  you your yours we our us they their them i my me he she his her
  if so because since until while although though however therefore whether either neither
  assessment assessments assessed assessor assessors assessing department value values valuation valuations valued
  market estimate estimated estimates estimating appraisal appraisals range ranges comparable comparables comps comp
  sale sales sold home homes house houses property properties parcel parcels record records recorded
  city boston fiscal year years fy tax taxes taxable bill bills first second third actual due date dates dated
  deadline deadlines filing file filed abatement abatements application applications residential exemption exemptions
  lead leads eligibility eligible status board appellate atb appeal appeals timeline milestone milestones deemed denial
  month months day days week weeks count counts counted found need needs needed required requires require minimum
  enough insufficient top bottom high low higher lower upper end ends support supports supported supporting suggest suggests
  data dataset local extract evidence source sources legal law information advice fee fees entry
  floor area square feet foot ft sq built condition attribute attributes neighborhood zip code
  price prices dollar dollars usd amount amounts difference differences exceeds exceed exceeded
  lookup result results match matches matched confirm check verify note see read review compare compared unclear anything
  ask
  passed upcoming open closed already yet still now today currently current previous prior next last
  shown shows show indicates indicate based uses used using calculated computed listed reported reports
  falls fall sits lies remains remain appears appear lie sit
  recent recently nearby similar same different differs
  one two three four five six seven eight nine ten eleven twelve zero none number numbers
  million thousand hundred
  st nd rd th
  isn't aren't wasn't doesn't don't
  `
    .split(/\s+/)
    .filter(Boolean),
)

/**
 * The words a statement may open with: determiners, pronouns, prepositions, nouns of the record, and verbs that only
 * point at information. Any other opening (a verb such as "show", "may", "drop") makes the sentence an instruction.
 */
export const SENTENCE_STARTERS: ReadonlySet<string> = new Set(
  `
  a an the this that these those it its there here which what when where why how only also both each every per
  about above below within between over under in on at for from by with as if so because since until while although
  though however therefore whether either neither more less most same other another such all any some several few many
  much no not none you your yours we our us they their them i my he she his her
  assessed assessment assessments assessor assessors value values valuation valuations market estimated estimate estimates
  comparable comparables comps sales sale homes home houses house properties property parcel parcels records record
  city boston fiscal fy taxes tax bill bills deadline deadlines filing abatement abatements application applications
  residential exemption exemptions leads lead eligibility status board appellate atb appeal appeals timeline milestones
  milestone data dataset local evidence sources source legal information advice fee fees floor area square condition
  neighborhood zip prices price dollars amount amounts difference differences recent nearby similar
  one two three four five six seven eight nine ten eleven twelve zero number numbers
  confirm check verify see note read compare review first second third actual previous prior current next last today currently
  `
    .split(/\s+/)
    .filter(Boolean),
)

/** Month-day dates ("January 1, 2025"); read by the date checks, removed before the vocabulary check. */
const MONTH_DATE = /\b(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2}(?:st|nd|rd|th)?(?:,? \d{4})?|\d{1,2}(?:st|nd|rd|th)? (?:of )?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:,? \d{4})?)\b/g

/** Process words: a sentence about these that the guard cannot fully read is treated as an outcome statement. */
const CASE_PROCESS = /\b(?:board|atb|appellate|assessors?|assessing department|city|boston|appeals?|abatements?|case|application|petition|hearing)\b/

/**
 * Read each sentence against the vocabulary. A word outside it makes the sentence unconfirmable
 * (unsupported-conclusion); an unknown first word is read as an instruction (advice only); an unknown word in a
 * sentence about the appeal process is read as an outcome statement (advice and unsupported-conclusion). Sentences the
 * pattern rules already classify are left to them, so their reasons stay precise.
 */
function outsideVocabulary(text: string): RejectionReason[] {
  const reasons = new Set<RejectionReason>()
  for (const raw of text.split(/[.!?;:](?:\s|$)/)) {
    const sentence = raw.trim()
    // A sentence the pattern rules already classify (advice, an instruction, a prediction) keeps their precise reasons.
    if (classified(sentence)) continue
    const words = sentence
      .replace(MONTH_DATE, ' ')
      .replace(/[^a-z' -]/g, ' ')
      .split(/[\s-]+/)
      .map((w) => w.replace(/^'+|'+$/g, ''))
      .filter(Boolean)
    if (words.length === 0) continue
    if (!SENTENCE_STARTERS.has(words[0])) {
      reasons.add('inappropriate-legal-advice') // a statement opens with a determiner, pronoun or noun; anything else instructs
      continue
    }
    const unknown = words.filter((w) => !VOCABULARY.has(w))
    if (unknown.length === 0) continue
    if (CASE_PROCESS.test(sentence)) {
      reasons.add('inappropriate-legal-advice') // an unreadable statement about the case is an outcome statement
      reasons.add('unsupported-conclusion')
    } else {
      reasons.add('unsupported-conclusion') // otherwise it is unconfirmable
    }
  }
  return [...reasons]
}

/** A sentence the advice and prediction patterns already classify; later checks leave it to them. */
const classified = (sentence: string) => ADVICE.some((re) => re.test(sentence)) || instructs(sentence) || PREDICTION.some((re) => re.test(sentence)) || predicts(sentence)
/** The text without the sentences those patterns classify. */
const unclassified = (text: string) =>
  text
    .split(/(?<=[.!?;:])\s/)
    .filter((sentence) => !classified(sentence.trim()))
    .join(' ')

/**
 * The critic's ruling on one claim's prose: the reasons to reject it, or none.
 * Exported so the rules can be tested one by one.
 */
export function reviewExplanation(claim: Claim): RejectionReason[] {
  const raw = claim.explanation?.text
  if (typeof raw !== 'string') return ['unsupported-conclusion']
  const text = normalizeProse(raw)
  const reasons = new Set<RejectionReason>()
  if (ADVICE.some((re) => re.test(text)) || instructs(text)) reasons.add('inappropriate-legal-advice')
  if (PREDICTION.some((re) => re.test(text)) || predicts(text)) {
    reasons.add('inappropriate-legal-advice')
    reasons.add('unsupported-conclusion')
  }
  if (CERTAINTY.some((re) => re.test(text))) reasons.add('unsupported-conclusion')
  if (contradictsTyped(text, claim) || contradictsDirection(unclassified(text), claim) || contradictsCountRoles(text, claim) || misstatesDeadline(text, claim)) {
    reasons.add('unsupported-conclusion')
  }
  for (const r of outsideVocabulary(text)) reasons.add(r)
  return [...reasons]
}
