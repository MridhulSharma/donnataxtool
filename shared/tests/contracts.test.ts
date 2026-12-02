/**
 * Contract-level tests: what the schemas accept and, mostly, what they refuse.
 * Each test starts from a valid synthetic fixture and breaks one thing.
 */
import { describe, expect, it } from 'vitest'
import {
  ALLOWED_TRANSITIONS,
  CONTRACT_VERSION,
  isAllowedTransition,
  LIMITS,
  parseContractJson,
  safeParseContract,
  TERMINAL_STATUSES,
  type ContractName,
} from '../contracts'
import { fixtureById } from '../fixtures'

const data = (id: string): any => structuredClone(fixtureById(id).data)

function rejects(name: ContractName, value: unknown, path?: RegExp): string[] {
  const parsed = safeParseContract(name, value)
  expect(parsed.ok, `expected ${name} to be rejected`).toBe(false)
  if (parsed.ok) return []
  if (path) expect(parsed.issues.map((i) => i.path).join(' | ')).toMatch(path)
  return parsed.issues.map((i) => i.message)
}

const accepts = (name: ContractName, value: unknown) => {
  const parsed = safeParseContract(name, value)
  expect(parsed.ok ? [] : parsed.issues).toEqual([])
}

const firstEvidence = (toolResult: any) => toolResult.result.evidence[0]

describe('contract version', () => {
  it('is required and must be supported', () => {
    expect(CONTRACT_VERSION).toBe('0.2')
    // 0.1 was the unpublished audited draft: no longer accepted.
    for (const version of ['0.1', '0.3', '1.0', '0.2.0', 0.2, '']) {
      const state = data('f09a-case-state-conflict')
      state.contractVersion = version
      const parsed = safeParseContract('CaseState', state)
      expect(parsed.ok).toBe(false)
      if (!parsed.ok) expect(parsed.code).toBe('unsupported-contract-version')
    }
    const missing = data('f09a-case-state-conflict')
    delete missing.contractVersion
    const parsed = safeParseContract('CaseState', missing)
    expect(!parsed.ok && parsed.code).toBe('invalid-schema')
  })

  it('is checked on every event in a stream', () => {
    const stream = data('f16-full-stream-above-range')
    stream[4].contractVersion = '9.9'
    const parsed = safeParseContract('AgentEventStream', stream)
    expect(!parsed.ok && parsed.code).toBe('unsupported-contract-version')
    expect(!parsed.ok && parsed.issues[0].path).toBe('4.contractVersion')
  })
})

describe('tool allowlist', () => {
  it.each(['fetchUrl', 'runSql', 'readFile', 'fileAbatement', 'findComps', 'callModel', 'LOOKUPPARCEL'])(
    'refuses the unknown tool %s in a request and a result',
    (tool) => {
      const request = data('f07a-parcel-not-found-request')
      request.tool = tool
      rejects('ToolCallRequest', request, /tool/)
      const result = data('f06-year-mismatch')
      result.tool = tool
      rejects('ToolCallRequest', result)
      rejects('ToolResult', result, /tool/)
    },
  )

  it('lets a model name the subject but never supply the facts', () => {
    const request = {
      contractVersion: CONTRACT_VERSION,
      toolCallId: 'call_fixture0099',
      sessionId: 'ses_fixture0001',
      investigationId: 'inv_fixture0001',
      tool: 'valueBySales',
      args: { parcelId: '2209990000', fiscalYear: 2026 },
    }
    accepts('ToolCallRequest', request)
    for (const extra of [{ assessedValue: 1 }, { sales: [] }, { floorArea: 1100 }, { url: 'https://x' }, { sql: 'select 1' }]) {
      rejects('ToolCallRequest', { ...request, args: { ...request.args, ...extra } }, /args/)
    }
    // The date a deadline is computed from comes from the case state, not the model.
    rejects('ToolCallRequest', { ...request, tool: 'nextFilingDeadline', args: { asOf: '2026-01-15' } }, /args/)
    accepts('ToolCallRequest', { ...request, tool: 'nextFilingDeadline', args: {} })
  })

  it('requires correlation and investigation ids on a request', () => {
    const request = data('f07a-parcel-not-found-request')
    delete request.investigationId
    rejects('ToolCallRequest', request, /investigationId/)
  })

  it('refuses markup in an address search', () => {
    const request = data('f07a-parcel-not-found-request')
    request.args.query = { by: 'address', text: '<script>alert(1)</script>' }
    rejects('ToolCallRequest', request, /args\.query\.text/)
  })
})

describe('required and unexpected fields', () => {
  it('rejects a missing required field', () => {
    const result = data('f01-lookup-success')
    delete firstEvidence(result).data.assessedTotal
    rejects('ToolResult', result, /assessedTotal/)
  })

  it('rejects an unexpected field rather than stripping it', () => {
    const state = data('f09a-case-state-conflict')
    state.ownerName = 'Jane Example'
    rejects('CaseState', state)

    const event = data('f13-clarification-event')
    event.reasoning = 'chain of thought'
    rejects('AgentEvent', event)

    const statement = data('f09a-case-state-conflict')
    statement.homeownerStatements[0].phone = '555-0100'
    rejects('CaseState', statement, /homeownerStatements\.0/)
  })
})

describe('absent, null and zero are different', () => {
  it('distinguishes a known-unknown from a missing field', () => {
    const result = data('f01-lookup-success')
    firstEvidence(result).data.residentialExemptionApplied = null
    accepts('ToolResult', result)
    delete firstEvidence(result).data.residentialExemptionApplied
    rejects('ToolResult', result, /residentialExemptionApplied/)
  })

  it('accepts zero where zero is a value, and refuses it where it is impossible', () => {
    const result = data('f01-lookup-success')
    firstEvidence(result).data.grossTax = 0
    accepts('ToolResult', result)
    firstEvidence(result).data.assessedTotal = 0
    rejects('ToolResult', result, /assessedTotal/)

    const within = data('f03-valuation-within-range')
    expect(firstEvidence(within).data.aboveRangeBy).toBe(0)
    accepts('ToolResult', within)

    const claim = { ...data('f12a-rejected-claims')[0], value: { unit: 'USD', amount: 0 } }
    rejects('Claim', claim, /value/)
  })

  it('does not treat null as zero for a count', () => {
    const insufficient = data('f05a-valuation-insufficient-sales')
    insufficient.result.found = 0
    accepts('ToolResult', insufficient)
    const evidence = data('f05b-valuation-abstention-evidence')
    evidence.data.found = null
    rejects('Evidence', evidence, /found/)
  })
})

describe('NaN and Infinity', () => {
  it.each([
    ['miles NaN', (e: any) => (e.data.comparables[0].miles = Number.NaN)],
    ['sale price Infinity', (e: any) => (e.data.comparables[0].salePrice = Number.POSITIVE_INFINITY)],
    ['months -Infinity', (e: any) => (e.data.comparables[0].monthsBeforeValuation = Number.NEGATIVE_INFINITY)],
    ['indicated value NaN', (e: any) => (e.data.indicatedValue = Number.NaN)],
  ])('rejects %s', (_label, mutate) => {
    const result = data('f02-valuation-above-range')
    mutate(firstEvidence(result))
    rejects('ToolResult', result)
  })
})

describe('discriminated unions', () => {
  it('rejects a payload under the wrong discriminant', () => {
    const event = data('f13-clarification-event')
    event.type = 'tool-started'
    rejects('AgentEvent', event)

    const result = data('f02-valuation-above-range')
    result.tool = 'assess'
    rejects('ToolResult', result)
  })

  it('rejects a success that holds another tool’s evidence', () => {
    const result = data('f02-valuation-above-range')
    result.result.evidence = data('f08-record-discrepancy').result.evidence
    rejects('ToolResult', result)
  })
})

describe('success and failure do not mix', () => {
  it('a failure cannot carry evidence, values or a document', () => {
    const notFound = data('f07a-parcel-not-found')
    accepts('ToolResult', notFound)
    rejects('ToolResult', { ...notFound, result: { ...notFound.result, evidence: data('f01-lookup-success').result.evidence } })
    const unavailable = data('f07c-sales-unavailable')
    rejects('ToolResult', { ...unavailable, result: { ...unavailable.result, indicatedValue: 950000 } })
  })

  it('a success cannot carry a failure reason', () => {
    const result = data('f02-valuation-above-range')
    result.result.reason = 'too-few-comparables'
    rejects('ToolResult', result)
  })

  it('a successful valuation must be a valued one', () => {
    const result = data('f02-valuation-above-range')
    result.result.evidence = [data('f05b-valuation-abstention-evidence')]
    rejects('ToolResult', result, /status/)
  })

  it('an insufficient-evidence reason must fit the tool', () => {
    const result = data('f05a-valuation-insufficient-sales')
    result.result.reason = 'filing-date-required'
    rejects('ToolResult', result, /reason/)
  })

  it('a year mismatch cannot list the requested year as available', () => {
    const result = data('f06-year-mismatch')
    result.result.availableFiscalYears = [2026, 2027]
    rejects('ToolResult', result)
  })
})

describe('abstention carries no estimate', () => {
  it.each(['indicatedValue', 'range', 'position', 'aboveRangeBy', 'confidence'])(
    'an insufficient-sales record cannot carry %s',
    (field) => {
      const evidence = data('f05b-valuation-abstention-evidence')
      evidence.data[field] = field === 'range' ? { low: 1, high: 2 } : field === 'position' ? 'above-range' : field === 'confidence' ? 'weak' : 1
      rejects('Evidence', evidence)
    },
  )

  it('an insufficient-evidence tool result cannot carry a range', () => {
    const result = data('f05a-valuation-insufficient-sales')
    result.result.range = { low: 900000, high: 1000000 }
    rejects('ToolResult', result)
  })

  it('an insufficient-evidence claim cannot carry an estimate', () => {
    const claim = {
      claimId: 'clm_fixture_abstain',
      evidenceIds: ['ev_f05_abstention'],
      type: 'insufficient-evidence',
      subject: 'sales-valuation',
      found: 2,
      needed: 3,
    }
    accepts('Claim', claim)
    rejects('Claim', { ...claim, low: { unit: 'USD', amount: 900000 } })
    rejects('Claim', { ...claim, estimate: 950000 })
  })

  it('fewer than the minimum cannot be reported as a valuation', () => {
    const result = data('f02-valuation-above-range')
    const e = firstEvidence(result)
    e.data.comparables = e.data.comparables.slice(0, 2)
    e.data.comparableCount = 2
    rejects('ToolResult', result, /comparableCount/)
    // and the minimum itself is the sales minimum, not one the producer chooses
    const raised = data('f02-valuation-above-range')
    firstEvidence(raised).data.minimumRequired = 7
    rejects('ToolResult', raised, /minimumRequired/)
  })
})

describe('evidence invariants', () => {
  it('the position must follow from the figures', () => {
    const result = data('f02-valuation-above-range')
    firstEvidence(result).data.position = 'within-range'
    rejects('ToolResult', result, /position/)
  })

  it('the difference above the range must be the arithmetic', () => {
    const result = data('f02-valuation-above-range')
    firstEvidence(result).data.aboveRangeBy += 1
    rejects('ToolResult', result, /aboveRangeBy/)
  })

  it('a dataset for another fiscal year is refused', () => {
    const result = data('f01-lookup-success')
    firstEvidence(result).scope.fiscalYear = 2027
    rejects('ToolResult', result, /fiscalYear/)
  })

  it('a valuation date must be January 1 before the fiscal year', () => {
    const result = data('f01-lookup-success')
    firstEvidence(result).provenance.dataset.valuationDate = '2026-01-01'
    rejects('ToolResult', result, /valuationDate/)
  })

  it('synthetic data must say so', () => {
    const result = data('f01-lookup-success')
    firstEvidence(result).limitations = []
    rejects('ToolResult', result, /limitations/)
  })

  it('a sales comparison cannot rest on a dataset without sale prices', () => {
    const result = data('f02-valuation-above-range')
    firstEvidence(result).provenance.dataset.hasSalePrices = false
    rejects('ToolResult', result, /dataset/)
  })

  it('a citywide record must say it has no sales', () => {
    const result = data('f07b-citywide-lookup')
    firstEvidence(result).limitations = ['synthetic-data']
    rejects('ToolResult', result, /limitations/)
  })

  it('provenance must fit the evidence type', () => {
    const result = data('f01-lookup-success')
    firstEvidence(result).provenance = { kind: 'homeowner-statement', statementId: 'stm_fixture0001' }
    rejects('ToolResult', result, /provenance/)
  })

  it('permit text must arrive wrapped as untrusted', () => {
    const result = data('f01-lookup-success')
    const permits = result.result.evidence.find((e: any) => e.type === 'permits')
    permits.data.permits[0].description = 'plain string'
    rejects('ToolResult', result, /description/)
  })

  it('an exemption lead never determines eligibility', () => {
    const result = data('f10-exemption-lead')
    firstEvidence(result).data.eligibilityDetermined = true
    rejects('ToolResult', result, /eligibilityDetermined/)
  })

  it('a record check is a question, and a jump runs upward', () => {
    const result = data('f08-record-discrepancy')
    firstEvidence(result).data.checks[0].toValue = 100
    rejects('ToolResult', result, /checks/)
    const noCaveat = data('f08-record-discrepancy')
    firstEvidence(noCaveat).limitations = ['synthetic-data']
    rejects('ToolResult', noCaveat, /limitations/)
  })

  it('a filing deadline must agree with its own roll and timing', () => {
    const result = data('f11b-next-filing-deadline')
    firstEvidence(result).data.rolled = true
    rejects('ToolResult', result, /rolled/)
    const passed = data('f11b-next-filing-deadline')
    firstEvidence(passed).data.timing = 'passed'
    rejects('ToolResult', passed, /timing/)
  })

  it('an appeal timeline needs a recorded filing date and no projected dates', () => {
    const result = data('f11c-timeline-from-filing-date')
    firstEvidence(result).provenance.inputs = []
    rejects('ToolResult', result, /inputs/)
    const projected = data('f11c-timeline-from-filing-date')
    firstEvidence(projected).data.projected = true
    rejects('ToolResult', projected)
  })

  it('disproportionate assessment is never ranked likely', () => {
    const result = {
      contractVersion: CONTRACT_VERSION,
      toolCallId: 'call_fixture0098',
      sessionId: 'ses_fixture0001',
      investigationId: 'inv_fixture0001',
      tool: 'rankGrounds',
      result: {
        status: 'success',
        grounds: [{ groundId: 'disproportionate', basis: 'disproportionate', strength: 'possible', cautionRequired: true }],
        inputs: [],
      },
    }
    accepts('ToolResult', result)
    result.result.grounds[0].strength = 'likely'
    rejects('ToolResult', result, /grounds/)
  })
})

describe('claims', () => {
  it('must cite at least one evidence id', () => {
    const claim = data('f12a-rejected-claims')[0]
    rejects('Claim', { ...claim, evidenceIds: [] }, /evidenceIds/)
    const missing = { ...claim }
    delete missing.evidenceIds
    rejects('Claim', missing, /evidenceIds/)
  })

  it.each(['predicted-outcome', 'win-probability', 'guaranteed-savings', 'legal-recommendation', 'appraisal'])(
    'has no type for %s',
    (type) => {
      rejects('Claim', { claimId: 'clm_fixture_bad', evidenceIds: ['ev_f02_valuation'], type })
    },
  )

  it('an estimate is labelled an estimate, a lead is not eligibility, a check is not a finding', () => {
    const range = data('f14-verified-result-event').claims[1]
    rejects('Claim', { ...range, label: 'appraisal' }, /label/)
    rejects('Claim', {
      claimId: 'clm_fixture_lead',
      evidenceIds: ['ev_f10_leads'],
      type: 'exemption-lead',
      parcelId: '2209990040',
      fiscalYear: 2026,
      leadId: 'residential',
      status: 'missing',
      eligibility: 'eligible',
    })
    rejects('Claim', {
      claimId: 'clm_fixture_check',
      evidenceIds: ['ev_f08_checks'],
      type: 'record-discrepancy',
      parcelId: '2209990040',
      fiscalYear: 2026,
      checkId: 'jump',
      characterization: 'city-error',
    })
  })

  it('a homeowner statement is never verified fact', () => {
    const claim = data('f09b-partial-result-conflict').claims[1]
    accepts('Claim', claim)
    rejects('Claim', { ...claim, verified: true }, /verified/)
  })

  it('model prose is bounded and must be marked untrusted', () => {
    const claim = data('f14-verified-result-event').claims[3]
    rejects('Claim', { ...claim, explanation: { untrusted: false, text: 'x' } })
    rejects('Claim', { ...claim, explanation: { untrusted: true, text: 'x'.repeat(LIMITS.explanationChars + 1) } })
    rejects('Claim', { ...claim, explanation: 'bare string' })
  })
})

describe('verification results', () => {
  const rejection = () => data('f12b-verification-rejection')

  it('a semantic pass cannot override a deterministic rejection', () => {
    const v = rejection()
    const digest = v.findings.find((f: any) => f.layer === 'semantic').explanationDigest
    v.semantic.status = 'pass'
    v.findings = v.findings.filter((f: any) => f.layer === 'deterministic')
    v.findings.push({ claimId: 'clm_f12_advice', layer: 'semantic', verdict: 'pass', reasons: [], evidenceIds: [], explanationDigest: digest })
    v.status = 'pass'
    rejects('VerificationResult', v, /status/)
  })

  it('cannot pass when the deterministic layer was unavailable', () => {
    const v = rejection()
    v.deterministic.status = 'unavailable'
    v.semantic = { status: 'not-run', criticVersion: null }
    v.findings = []
    v.status = 'pass'
    rejects('VerificationResult', v, /status/)
    v.status = 'unavailable'
    accepts('VerificationResult', v)
  })

  it('a finding must be consistent with its verdict', () => {
    const v = rejection()
    v.findings[3].reasons = ['mismatched-value']
    rejects('VerificationResult', v, /reasons/)
    const w = rejection()
    w.findings[0].reasons = []
    rejects('VerificationResult', w, /reasons/)
  })

  it('evidence and schema checks belong to the deterministic layer', () => {
    const v = rejection()
    v.findings[4].reasons = ['unknown-evidence']
    rejects('VerificationResult', v, /reasons/)
  })

  it('the deterministic layer must rule on every claim, once', () => {
    const v = rejection()
    v.findings = v.findings.filter((f: any) => f.claimId !== 'clm_f12_wrong_year')
    rejects('VerificationResult', v, /findings/)
    const dup = rejection()
    dup.findings.push(dup.findings[0])
    rejects('VerificationResult', dup, /findings/)
  })

  it('rejects an unknown reason code', () => {
    const v = rejection()
    v.findings[0].reasons = ['looks-wrong']
    rejects('VerificationResult', v)
  })
})

describe('events', () => {
  it('a verified-result must carry a passing verification', () => {
    const event = data('f14-verified-result-event')
    event.verification = data('f12b-verification-rejection')
    rejects('AgentEvent', event, /verification/)
  })

  it('a verified-result must cover exactly the claims it publishes', () => {
    const event = data('f14-verified-result-event')
    event.claims.push({ ...data('f12a-rejected-claims')[0], evidenceIds: ['ev_f02_valuation'] })
    rejects('AgentEvent', event, /verification\.claimIds/)
  })

  it('a published claim must ship with the evidence it cites', () => {
    const event = data('f14-verified-result-event')
    event.evidence = event.evidence.filter((e: any) => e.evidenceId !== 'ev_f14_fee')
    rejects('AgentEvent', event, /claims\.\d+\.evidenceIds/)
  })

  it('a partial result cannot publish unverified claims', () => {
    const event = data('f09b-partial-result-conflict')
    event.verification = null
    rejects('AgentEvent', event, /verification/)
  })

  it('a failure exposes a code, never a message or stack', () => {
    const stream = data('f15-tool-failure-stream')
    const failed = stream[3]
    accepts('AgentEvent', failed)
    rejects('AgentEvent', { ...failed, error: { ...failed.error, message: 'ECONNRESET at db.ts:41' } })
    rejects('AgentEvent', { ...failed, error: { ...failed.error, code: 'ECONNRESET' } })
    rejects('AgentEvent', { ...failed, stack: 'Error: ...' })
  })

  it('a clarification offers candidates only for a parcel question', () => {
    const event = data('f13-clarification-event')
    event.question.kind = 'provide-filing-date'
    rejects('AgentEvent', event, /candidates/)
  })

  it('a stream is gapless, starts once and stops at a terminal event', () => {
    const gap = data('f16-full-stream-above-range')
    gap.splice(3, 1)
    rejects('AgentEventStream', gap, /sequence/)

    const afterEnd = data('f15-tool-failure-stream')
    afterEnd.push({ ...afterEnd[1], eventId: 'evt_fixture0099', sequence: 4, toolCallId: 'call_fixture0099' })
    rejects('AgentEventStream', afterEnd)

    const orphan = data('f15-tool-failure-stream')
    orphan.splice(1, 1)
    orphan.forEach((e: any, i: number) => (e.sequence = i))
    rejects('AgentEventStream', orphan, /toolCallId/)
  })
})

describe('case state', () => {
  it('cannot investigate a parcel the homeowner has not confirmed', () => {
    const state = data('f09a-case-state-conflict')
    state.parcel = { status: 'proposed', parcelId: '2209990040' }
    rejects('CaseState', state, /parcel/)
    state.status = 'collecting'
    accepts('CaseState', state)
  })

  it('awaiting clarification needs a blocking question', () => {
    const state = data('f09a-case-state-conflict')
    state.status = 'awaiting-clarification'
    rejects('CaseState', state, /unresolvedQuestions/)
    state.unresolvedQuestions = [{ questionId: 'qst_fixture0002', kind: 'provide-filing-date', blocking: true }]
    accepts('CaseState', state)
  })

  it('does not accept a statement about another parcel', () => {
    const state = data('f09a-case-state-conflict')
    state.homeownerStatements[0].parcelId = '2209990000'
    rejects('CaseState', state, /homeownerStatements/)
  })

  it('statements are always unverified', () => {
    const state = data('f09a-case-state-conflict')
    state.homeownerStatements[0].verification = 'verified'
    rejects('CaseState', state, /verification/)
  })

  it('terminal states have no way out', () => {
    for (const status of TERMINAL_STATUSES) expect(ALLOWED_TRANSITIONS[status]).toEqual([])
    expect(isAllowedTransition('complete', 'investigating')).toBe(false)
    expect(isAllowedTransition('collecting', 'complete')).toBe(false)
    expect(isAllowedTransition('verifying', 'complete')).toBe(true)
  })
})

describe('size bounds', () => {
  it('refuses an oversized client request before parsing it', () => {
    const request = data('f00-client-start-request')
    request.message = 'x'.repeat(LIMITS.clientRequestBytes)
    const parsed = parseContractJson('ClientRequest', JSON.stringify(request))
    expect(!parsed.ok && parsed.code).toBe('payload-too-large')
  })

  it('counts bytes, not characters', () => {
    // 6,000 euro signs are 6,000 characters but 18,000 bytes.
    const parsed = parseContractJson('ClientRequest', JSON.stringify({ message: '€'.repeat(6000) }))
    expect(!parsed.ok && parsed.code).toBe('payload-too-large')
  })

  it('bounds strings and arrays inside a valid-sized body', () => {
    const request = data('f00-client-start-request')
    request.message = 'x'.repeat(LIMITS.homeownerMessageChars + 1)
    rejects('ClientRequest', request, /message/)

    const event = data('f14-verified-result-event')
    const claim = event.claims[0]
    event.claims = Array.from({ length: LIMITS.claimsPerMessage + 1 }, (_, i) => ({ ...claim, claimId: `clm_bulk_${String(i).padStart(4, '0')}` }))
    rejects('AgentEvent', event, /claims/)
  })

  it('reports invalid JSON as such', () => {
    const parsed = parseContractJson('ClientRequest', '{"contractVersion": "0.1",')
    expect(!parsed.ok && parsed.code).toBe('invalid-json')
  })

  it('accepts a valid body through the JSON path', () => {
    const parsed = parseContractJson('ClientRequest', JSON.stringify(data('f00-client-start-request')))
    expect(parsed.ok).toBe(true)
  })

  it('does not echo input values in its error messages', () => {
    const request = data('f00-client-start-request')
    request.parcelQuery.parcelId = 'SECRET-VALUE-123'
    const parsed = safeParseContract('ClientRequest', request)
    expect(parsed.ok).toBe(false)
    expect(JSON.stringify(parsed)).not.toContain('SECRET-VALUE-123')
  })
})
