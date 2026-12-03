/**
 * C-03: the semantic critic.
 *
 * Implements the `SemanticCritic` seam from shared/contracts. It reads the
 * free-form `explanation` a model attached to a claim, which C-02 never reads,
 * and rejects prose that (AGENT_CONTRACTS.md §7.3):
 *   - gives legal advice, or predicts an outcome      → `inappropriate-legal-advice`
 *     (a prediction is also `unsupported-conclusion`: nothing supports it);
 *   - states a figure, year, date, count or direction the claim's typed values
 *     do not, or more certainty than they carry       → `unsupported-conclusion`.
 *
 * The critic is code, not a model, and it is strict on purpose: it passes only
 * prose it can confirm against the claim's own typed values. A false rejection
 * costs little, because the orchestrator drops the prose and publishes the
 * structured claim alone (§7.2); a false pass would publish an unchecked
 * sentence. Every figure the homeowner sees is rendered from the typed fields
 * anyway, never lifted from prose (§7.1).
 *
 * The critic never changes a deterministic finding. `withSemanticReview` merges
 * its findings into C-02's result and derives the overall status from both
 * layers, so a semantic pass can never override a deterministic rejection. If
 * the critic throws or returns a review that does not fit, the semantic layer is
 * `unavailable` and the result cannot pass.
 */
import {
  contentDigest,
  safeParseContract,
  type Claim,
  type ClaimFinding,
  type DeterministicVerifier,
  type RejectionReason,
  type SemanticCritic,
  type VerificationResult,
} from '../../shared/contracts'

export const CRITIC_VERSION = 'c03-0.1.0'

/* ------------------------------------------------------------------ *
 * Reading the prose
 * ------------------------------------------------------------------ */

/** Fold the tricks that hide words from a pattern: compatibility forms, invisible characters, odd quotes and dashes. */
export function normalizeProse(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[­᠎​-‏‪-‮⁠-⁤⁦-⁩﻿]/g, '')
    .replace(/͏/g, '') // combining grapheme joiner, kept out of the class above
    .replace(/[‘’‛ʼ`´]/g, "'")
    .replace(/[‐-―−]/g, '-')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .trim()
}

/** Advice: telling the homeowner what to do about their case. */
const ADVICE: RegExp[] = [
  // Any recommendation addressed to the reader: prose explains a claim, it never directs the homeowner.
  /\byou(?:'d| would)? (?:should|must|need to|ought to|have to|had better|'d better|better|may want to|might want to|could|can|might consider|may consider|may wish to|might wish to)\b/,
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
const FORECAST = /\b(?:will|won't|would|wouldn't|likely|unlikely|probably|probable|possibly|chances?|odds|expect(?:ed|s)?|should|may|might|could|going to|bound to|sure to|certain to|set to|poised to)\b/
const OUTCOME = /\b(?:board|atb|appellate tax board|assessors?|assessing department|the city|boston|appeals?|abatements?|case|decision|ruling|outcome|hearing|side with|in your favou?r|agree with you|accept(?:s|ed)?|grant(?:s|ed)?|approv\w*|den(?:y|ies|ied)|reject\w*|refund\w*|reduc\w*|lower(?:s|ed)? (?:the |your )?(?:assessment|value|bill|taxe?s?)|win|won|lose|lost|prevail\w*|succe\w*|overturn\w*)\b/
const predicts = (text: string) => text.split(/[.!?;]/).some((sentence) => FORECAST.test(sentence) && OUTCOME.test(sentence))

/** Certainty the typed values do not carry: an estimate stated as fact, or blame as a finding. */
const CERTAINTY: RegExp[] = [
  /\b(?:definitely|certainly|undoubtedly|unquestionably|surely|obviously|clearly|for sure|without (?:a |any )?doubt|no doubt|beyond (?:any |a )?doubt|proves?|proven|proof)\b/,
  /\bexact(?:ly)? (?:value|worth|market value|price)\b/,
  /\b(?:is|are|was) (?:really |actually |truly )?worth\b/,
  /\b(?:the city|the assessor|assessors?|boston) (?:made a mistake|is wrong|was wrong|got it wrong|overcharged|cheated|lied|is overcharging)\b/,
]

type Direction = 'above-range' | 'within-range' | 'below-range'
/** Words that put the assessment on one side of the comparison, and the words that name the comparison. */
const COMPARISON: [Direction, RegExp][] = [
  ['above-range', /\b(?:above|over|higher|exceeds?|exceeding|exceeded|greater than|more than|beyond|outside)\b/],
  ['below-range', /\b(?:below|under|lower|less than|beneath|short of)\b/],
  ['within-range', /\b(?:within|inside|in line with|consistent with|in keeping with|matches|matching|in the range|reasonable|fair)\b/],
]
const COMPARED_WITH = /\b(?:range|comparables?|comps?|sales|market|estimated?|similar|neighbou?r\w*|what .{0,30}support)\b/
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

  // Money: "$1,160,100", "$1.16 million", "950k", "187,310 dollars". Abbreviated figures must round to a typed one.
  const money = (int: string, frac: string | undefined, scale: string | undefined) => {
    const value = Number(int.replace(/,/g, '') + (frac ? `.${frac}` : ''))
    const mult = !scale ? 1 : /^(?:m|mil|million)$/.test(scale) ? 1e6 : 1e3
    const places = frac ? frac.length : 0
    const ok = t.money.some((a) => (mult === 1 ? a === value : Number((a / mult).toFixed(places)) === value))
    if (!ok) fail()
  }
  text = take(text, /\$ ?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))? ?(million|mil|thousand|m|k)?\b/g, (m) => money(m[1], m[2], m[3]))
  text = take(text, /\b(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))? ?(million|thousand|k)? ?(?:dollars|usd)\b/g, (m) => money(m[1], m[2], m[3]))
  text = take(text, /\b(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(k)\b/g, (m) => money(m[1], m[2], m[3]))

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

  // Bare years, then any other figure: each must be one the claim states.
  text = take(text, /\b(1[6-9]\d{2}|20\d{2}|2100)\b/g, (m) => {
    if (!t.years.has(Number(m[1]))) fail()
  })
  take(text, /(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/g, (m) => {
    if (!t.numbers.has(Number(m[0].replace(/,/g, '')))) fail()
  })

  return bad
}

/** Directions (above / within / below the range) the claim does not state, or that a negation makes unclear. */
function contradictsDirection(text: string, claim: Claim): boolean {
  const expected = typedValues(claim).direction
  for (const clause of text.split(/[.!?;:,]| but | while | whereas /)) {
    const said = new Set<Direction>()
    for (const [d, re] of VERDICT_WORDS) if (re.test(clause)) said.add(d)
    if (COMPARED_WITH.test(clause)) for (const [d, re] of COMPARISON) if (re.test(clause)) said.add(d)
    if (said.size === 0) continue
    if (NEGATED.test(clause) || said.size > 1 || !said.has(expected as Direction)) return true
  }
  return false
}

/** Number words a count may be written in. */
const COUNT_TOKEN = /\b(\d+|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/g
const countOf = (w: string) => (/^\d+$/.test(w) ? Number(w) : NUMBER_WORDS[w])

/**
 * For an abstention, each count must be stated in its own role: "two found, three needed", never the reverse.
 * A role word that looks back (`found`, `needed`) takes the nearest count before it in its clause; one that
 * looks ahead (`need`, `requires`, `at least`) takes the next count after it.
 */
function contradictsCountRoles(text: string, claim: Claim): boolean {
  if (claim.type !== 'insufficient-evidence' || claim.found === null || claim.needed === null) return false
  const roles: [RegExp, 'back' | 'ahead', number][] = [
    [/\b(?:found|available|located|identified|sold|exist|on record)\b/g, 'back', claim.found],
    [/\b(?:needed|required|necessary)\b/g, 'back', claim.needed],
    [/\b(?:needs?|requires?|requiring|minimum of|at least|a minimum)\b/g, 'ahead', claim.needed],
  ]
  for (const clause of text.split(/[.!?;:,]| but | while | whereas | and /)) {
    const counts = [...clause.matchAll(COUNT_TOKEN)].map((m) => ({ at: m.index, n: countOf(m[1]) }))
    for (const [re, look, want] of roles) {
      for (const m of clause.matchAll(re)) {
        const pick = look === 'back' ? counts.filter((c) => c.at < m.index).pop() : counts.find((c) => c.at > m.index)
        if (pick && pick.n !== want) return true
      }
    }
  }
  return false
}

/**
 * The critic's ruling on one claim's prose: the reasons to reject it, or none.
 * Exported so the rules can be tested one by one.
 */
export function reviewExplanation(claim: Claim): RejectionReason[] {
  const raw = claim.explanation?.text
  if (typeof raw !== 'string') return ['unsupported-conclusion']
  const text = normalizeProse(raw)
  const reasons = new Set<RejectionReason>()
  if (ADVICE.some((re) => re.test(text))) reasons.add('inappropriate-legal-advice')
  if (PREDICTION.some((re) => re.test(text)) || predicts(text)) {
    reasons.add('inappropriate-legal-advice')
    reasons.add('unsupported-conclusion')
  }
  if (CERTAINTY.some((re) => re.test(text))) reasons.add('unsupported-conclusion')
  if (contradictsTyped(text, claim) || contradictsDirection(text, claim) || contradictsCountRoles(text, claim)) reasons.add('unsupported-conclusion')
  return [...reasons]
}

/* ------------------------------------------------------------------ *
 * The seam and the merge
 * ------------------------------------------------------------------ */

/**
 * The C-03 critic. One semantic finding per claim with an explanation. A pass
 * cites the evidence C-02 checked the typed values against (the prose repeats
 * only those values); a rejection rests on the prose itself and cites none.
 */
export function createSemanticCritic(): SemanticCritic {
  return ({ claims, deterministicResult }) => ({
    criticVersion: CRITIC_VERSION,
    findings: claims
      .filter((c) => c.explanation !== undefined)
      .map((c): ClaimFinding => {
        const reasons = reviewExplanation(c)
        const checked = deterministicResult.findings.find((f) => f.layer === 'deterministic' && f.claimId === c.claimId)
        return {
          claimId: c.claimId,
          layer: 'semantic',
          verdict: reasons.length ? 'reject' : 'pass',
          reasons,
          evidenceIds: reasons.length ? [] : (checked?.evidenceIds ?? []),
          explanationDigest: contentDigest(c.explanation),
        }
      }),
  })
}

type Status = VerificationResult['status']
const summarise = (fs: readonly ClaimFinding[]): Status =>
  fs.some((f) => f.verdict === 'reject') ? 'reject' : fs.some((f) => f.verdict === 'unavailable') ? 'unavailable' : 'pass'

/** Overall status from the two layers (AGENT_CONTRACTS.md §8): the critic can only make things stricter. */
function overall(deterministic: Status, semantic: Status | 'not-run'): Status {
  if (deterministic !== 'pass') return deterministic
  return semantic === 'reject' ? 'reject' : semantic === 'unavailable' ? 'unavailable' : 'pass'
}

/**
 * Merge a critic's review of the claims' prose into C-02's result. The
 * deterministic findings are kept exactly as C-02 issued them. The review must
 * rule once on every explained claim, naming that claim's exact explanation;
 * a critic that throws, or a review or result that does not fit, leaves the
 * semantic layer `unavailable`.
 */
export function withSemanticReview(issued: VerificationResult, claims: readonly Claim[], critic: SemanticCritic): VerificationResult {
  // Snapshot C-02's result and the claims before the critic runs. The critic gets copies of its own, so nothing it
  // does to its input can change a deterministic finding, the binding, or what the explanations' digests are.
  const deterministicResult = structuredClone(issued)
  claims = structuredClone(claims)
  const detFindings = deterministicResult.findings.filter((f) => f.layer === 'deterministic')
  const explained = claims.filter((c) => c.explanation !== undefined)
  if (explained.length === 0) return deterministicResult

  const unavailable = () =>
    ({
      ...deterministicResult,
      status: overall(deterministicResult.deterministic.status, 'unavailable'),
      semantic: { status: 'unavailable', criticVersion: null },
      findings: detFindings,
    }) as VerificationResult

  try {
    const review = critic({ claims: structuredClone(claims), deterministicResult: structuredClone(deterministicResult) })
    const want = new Map(explained.map((c) => [c.claimId as string, contentDigest(c.explanation)]))
    const sem = review.findings
    const fits =
      sem.length === want.size &&
      new Set(sem.map((f) => f.claimId)).size === sem.length &&
      sem.every((f) => f.layer === 'semantic' && want.get(f.claimId) === f.explanationDigest)
    if (!fits) return unavailable()

    const semantic = summarise(sem)
    const merged = {
      ...deterministicResult,
      status: overall(deterministicResult.deterministic.status, semantic),
      semantic: { status: semantic, criticVersion: review.criticVersion },
      findings: [...detFindings, ...sem],
    }
    const parsed = safeParseContract('VerificationResult', merged)
    return parsed.ok ? parsed.value : unavailable()
  } catch {
    return unavailable()
  }
}

/** Both layers behind one call, with the same signature as the C-02 seam: what A-08 calls. */
export function createVerifier(layers: { deterministic: DeterministicVerifier; critic: SemanticCritic }): DeterministicVerifier {
  return (input) => withSemanticReview(layers.deterministic(input), input.claims, layers.critic)
}
