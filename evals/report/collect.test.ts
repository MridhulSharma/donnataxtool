/**
 * C-08: the collector. Each test starts from a complete, consistent, integrated set of results (which approves) and
 * changes one thing, so each rule is shown to block on its own. JSON and Markdown are both checked.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildReport, fromHarness, fromPlaywright, fromVitest, loadRegister, parseRegister, sameCommit, toMarkdown, type BuildInput, type RegisterLoad, type SuiteResult } from './collect'
import { catalogue, EXEC, FULL_BROWSER, FULL_UNIT, harness, INVOCATION, OTHER, playwright, REGISTER, runOf, SHA, START, vitest } from './testkit'

const CAT = catalogue(['GC-01', 'GC-02'])
const goodHarness = () => harness([{ id: 'GC-01' }, { id: 'GC-02' }])
const clean = { shaBefore: SHA, shaAfter: SHA, branch: 'candidate', cleanBefore: true, cleanAfter: true }

/** Everything complete, consistent and integrated. */
function inputs(over: { unit?: SuiteResult; harness?: SuiteResult; harnessJson?: unknown; browser?: SuiteResult | null } = {}): BuildInput {
  const hj = over.harnessJson ?? goodHarness()
  const suites = [
    over.unit ?? fromVitest(vitest(FULL_UNIT), runOf('unit', EXEC.none)),
    over.harness ?? fromHarness(hj, runOf('agent-harness', EXEC.composed), CAT),
    ...(over.browser === null ? [] : [over.browser ?? fromPlaywright(playwright(FULL_BROWSER), runOf('browser', EXEC.composedBrowser))]),
  ]
  return { invocationId: INVOCATION, candidate: clean, suites, harnessJson: hj, catalogue: CAT, register: REGISTER, now: () => new Date(START + 5000) }
}
const build = (over: Parameters<typeof inputs>[0] = {}, extra: Partial<BuildInput> = {}) => buildReport({ ...inputs(over), ...extra })
const blocked = (r: ReturnType<typeof build>, fragment: string) => {
  expect(r.verdict).toBe('blocked')
  expect(r.blockers.join('\n')).toContain(fragment)
}

describe('C-08 the baseline: complete, consistent, integrated evidence approves', () => {
  it('approves, in JSON and Markdown', () => {
    const r = build()
    expect(r.blockers).toEqual([])
    expect(r.incomplete).toEqual([])
    expect(r.verdict).toBe('approved')
    expect(r.coverage.every((k) => k.met)).toBe(true)
    expect(toMarkdown(r)).toContain('**APPROVED for demo.**')
  })
})

describe('C08-2 required evaluation coverage', () => {
  it('one golden case instead of the full catalogue blocks', () => {
    const hj = harness([{ id: 'GC-01' }])
    blocked(build({ harnessJson: hj }), 'coverage not met: golden: all 2 cases of evals/golden/cases.v0.json v0.2.5 evaluated (missing GC-02')
  })

  it('a required golden case missing from a larger set blocks, and so does a case the catalogue does not have', () => {
    const hj = harness([{ id: 'GC-01' }, { id: 'GC-99' }])
    const r = build({ harnessJson: hj })
    blocked(r, 'missing GC-02; not in the catalogue GC-99')
  })

  it('a case that did not pass blocks golden coverage', () => {
    blocked(build({ harnessJson: harness([{ id: 'GC-01' }, { id: 'GC-02', status: 'fail' }]) }), 'coverage not met: golden: every case passed (not passed: GC-02)')
  })

  it('a passing case without an allowed branch, or on a branch the catalogue does not list, blocks', () => {
    const cat = catalogue(['GC-01', 'GC-02'], { 'GC-02': ['valued', 'insufficient'] })
    for (const branch of [null, 'invented']) {
      const hj = harness([{ id: 'GC-01' }, { id: 'GC-02', branch }])
      const r = buildReport({ ...inputs({ harnessJson: hj, harness: fromHarness(hj, runOf('agent-harness', EXEC.composed), cat) }), catalogue: cat })
      blocked(r, 'no allowed branch recorded: GC-02')
    }
    const ok = harness([{ id: 'GC-01' }, { id: 'GC-02', branch: 'valued' }])
    expect(buildReport({ ...inputs({ harnessJson: ok, harness: fromHarness(ok, runOf('agent-harness', EXEC.composed), cat) }), catalogue: cat }).verdict).toBe('approved')
  })

  it('golden checks not assessed are never passing: coverage blocks, and the note says so', () => {
    const hj = harness([{ id: 'GC-01', unassessed: ["Prose: 'You will win'"] }, { id: 'GC-02' }])
    const r = build({ harnessJson: hj })
    blocked(r, 'coverage not met: golden: every check assessed (items not assessed in 1 case(s): GC-01)')
    expect(r.incomplete.join('\n')).toContain('1 golden item(s) were not assessed')
  })

  it('missing adversarial tests block, and so do missing runtime-limit enforcement tests', () => {
    const noAdv = Object.fromEntries(Object.entries(FULL_UNIT).filter(([k]) => !k.startsWith('evals/adversarial/adversarial')))
    blocked(build({ unit: fromVitest(vitest(noAdv), runOf('unit', EXEC.none)) }), 'coverage not met: unit: C-06 adversarial (no tests)')
    const noLimits = Object.fromEntries(Object.entries(FULL_UNIT).filter(([k]) => !k.includes('runtime-limits')))
    blocked(build({ unit: fromVitest(vitest(noLimits), runOf('unit', EXEC.none)) }), 'coverage not met: unit: C-06 runtime-limit enforcement (no tests)')
  })

  it('an entirely skipped unit suite blocks: nothing executed, every area unmet', () => {
    const skipped = Object.fromEntries(Object.entries(FULL_UNIT).map(([k, v]) => [k, v.map(() => 'skipped' as const)]))
    const r = build({ unit: fromVitest(vitest(skipped), runOf('unit', EXEC.none)) })
    blocked(r, 'unit: nothing was executed')
    blocked(r, 'coverage not met: unit: Shared contracts (0 executed, 2 pending)')
  })

  it('an entirely skipped browser suite blocks', () => {
    const r = build({ browser: fromPlaywright(playwright(FULL_BROWSER.map((t) => ({ ...t, status: 'skipped' as const }))), runOf('browser', EXEC.composedBrowser)) })
    blocked(r, 'browser: nothing was executed (2 pending)')
    blocked(r, 'coverage not met: browser: Browser: assisted mode (0 executed, 1 pending)')
  })

  it('a missing required suite blocks', () => {
    blocked(build({ browser: null }), 'no results for the required browser suite')
  })
})

describe('C08-3 contradictory or malformed evidence never supports approval', () => {
  it('a vitest aggregate that contradicts the individual results blocks', () => {
    for (const over of [{ numFailedTests: 1 }, { numPassedTests: 99 }, { success: false }, { numTotalTests: -1 }]) {
      const u = fromVitest(vitest(FULL_UNIT, over), runOf('unit', EXEC.none))
      expect(u.trusted, JSON.stringify(over)).toBe(false)
      expect(build({ unit: u }).verdict).toBe('blocked')
    }
  })

  it('a vitest file reported passed with failing tests, or malformed entries, block', () => {
    const v = vitest(FULL_UNIT) as { testResults: { status: string; assertionResults: { status: string }[] }[] }
    v.testResults[0].assertionResults[0].status = 'exploded'
    blocked(build({ unit: fromVitest(v, runOf('unit', EXEC.none)) }), 'malformed vitest entr')
  })

  it('a Playwright global error blocks even when every test passed', () => {
    const p = playwright(FULL_BROWSER, { errors: [{ message: 'Error: webServer exited early' }] })
    blocked(build({ browser: fromPlaywright(p, runOf('browser', EXEC.composedBrowser, { exitCode: 1 })) }), 'Playwright reported 1 global error(s): Error: webServer exited early')
  })

  it('missing or malformed browser attempts block', () => {
    const noAttempts = playwright([...FULL_BROWSER, { title: 'x', results: [] }])
    blocked(build({ browser: fromPlaywright(noAttempts, runOf('browser', EXEC.composedBrowser)) }), '"x" is reported expected with no attempts')
    const bad = playwright([...FULL_BROWSER, { title: 'y', results: ['exploded'] }])
    blocked(build({ browser: fromPlaywright(bad, runOf('browser', EXEC.composedBrowser)) }), 'malformed attempts for "y"')
  })

  it('contradictory retry or flaky classification blocks', () => {
    const expectedButRetried = playwright([...FULL_BROWSER, { title: 'z', results: ['failed', 'passed'] }])
    blocked(build({ browser: fromPlaywright(expectedButRetried, runOf('browser', EXEC.composedBrowser)) }), '"z" is expected but needed 2 attempts (that is flaky)')
    const flakyWithoutFailure = playwright([...FULL_BROWSER, { title: 'f', status: 'flaky', results: ['passed', 'passed'] }])
    blocked(build({ browser: fromPlaywright(flakyWithoutFailure, runOf('browser', EXEC.composedBrowser)) }), '"f" is reported flaky without a failed attempt and a later pass')
    const realFlaky = playwright([...FULL_BROWSER, { title: 'g', status: 'flaky' }])
    blocked(build({ browser: fromPlaywright(realFlaky, runOf('browser', EXEC.composedBrowser)) }), 'browser: 1 failing test(s)')
  })

  it('Playwright stats that disagree with the tests, or are not counts, block', () => {
    for (const stats of [{ expected: 5 }, { unexpected: 1 }, { skipped: -1 }]) {
      const p = playwright(FULL_BROWSER)
      Object.assign(p.stats, stats)
      expect(fromPlaywright(p, runOf('browser', EXEC.composedBrowser)).trusted, JSON.stringify(stats)).toBe(false)
    }
  })

  it('a harness case reported passing with a failed check blocks', () => {
    const hj = harness([{ id: 'GC-01', status: 'pass', checks: [{ id: 'claims-supported', blocking: true, pass: false }] }, { id: 'GC-02' }])
    ;(hj.cases[0] as { blockingFailure: boolean }).blockingFailure = false
    hj.totals.blockingFailures = 0
    blocked(build({ harnessJson: hj }), 'GC-01 is reported passing with failed checks (claims-supported)')
  })

  it('harness totals that contradict the cases, invalid counts, or duplicated cases block', () => {
    for (const [totals, fragment] of [[{ passed: 3 }, 'the harness reports passed 3, its cases give 2'], [{ notRun: 1.5 }, 'totals.notRun is not a count']] as const) {
      blocked(build({ harnessJson: harness([{ id: 'GC-01' }, { id: 'GC-02' }], {}, totals) }), fragment)
    }
    const dup = harness([{ id: 'GC-01' }, { id: 'GC-02' }])
    dup.cases.push({ ...dup.cases[0] })
    dup.totals.cases = 3
    dup.totals.passed = 3
    blocked(build({ harnessJson: dup }), 'golden case GC-01 is reported twice')
  })

  it('malformed result shapes block', () => {
    expect(fromVitest({ testResults: 'all good' }, runOf('unit', EXEC.none)).problems).toEqual(['the vitest result is malformed (no testResults list)'])
    expect(fromHarness({ cases: [] }, runOf('agent-harness', EXEC.composed), CAT).problems).toEqual(['the harness report is malformed (no totals or cases)'])
    expect(fromPlaywright({ suites: [] }, runOf('browser', EXEC.composedBrowser)).problems).toEqual(['the Playwright result is malformed (no suites or stats)'])
  })

  it('an exit code that does not fit the result blocks', () => {
    blocked(build({ unit: fromVitest(vitest(FULL_UNIT), runOf('unit', EXEC.none, { exitCode: 1 })) }), 'unit: exit code 1 does not fit 0 failure(s)')
    blocked(build({ harness: fromHarness(goodHarness(), runOf('agent-harness', EXEC.composed, { exitCode: 2 }), CAT) }), 'agent-harness: exit code 2 does not fit the report (expected 0)')
  })
})

describe('C08-4 integrated execution comes from the runner, not from the results', () => {
  it('a replay that calls itself live is a replay: mock, and blocked', () => {
    const hj = harness([{ id: 'GC-01' }, { id: 'GC-02' }], { mode: 'replay', agent: { name: 'replay:x', version: '1', declaredBackend: 'live' } })
    const r = build({ harnessJson: hj, harness: fromHarness(hj, runOf('agent-harness', EXEC.replay), CAT) })
    expect(r.suites.find((s) => s.id === 'agent-harness')!.mode).toBe('mock')
    blocked(r, 'agent-harness: replay with none model transport; demo approval needs the composed runtime')
    expect(r.incomplete.join('\n')).toContain('a replay of recorded output is not an execution of the application')
  })

  it('a mock backend labelled live or integrated in its own metadata is still a mocked backend', () => {
    const p = playwright(FULL_BROWSER, { config: { metadata: { backend: 'live', integrated: true } } })
    const r = build({ browser: fromPlaywright(p, runOf('browser', EXEC.mockBackend)) })
    expect(r.suites.find((s) => s.id === 'browser')!.mode).toBe('mock')
    blocked(r, 'browser: mocked-backend with none model transport; demo approval needs the composed runtime')
  })

  it('the composed runtime run by the runner is integrated, and says its model transport was an offline mock', () => {
    const r = build()
    const h = r.suites.find((s) => s.id === 'agent-harness')!
    expect(h).toMatchObject({ mode: 'integrated', execution: { application: 'composed-runtime', modelTransport: 'offline-mock' }, trusted: true })
    expect(toMarkdown(r)).toMatch(/\| Agent harness \(C-05\): injected run of "integrated-offline-runtime" \| composed-runtime \| offline-mock \| \*\*integrated\*\* \| yes \|/)
  })

  it('missing provenance, or a report that contradicts what the runner ran, blocks', () => {
    blocked(build({ harness: fromHarness(goodHarness(), runOf('agent-harness', null), CAT) }), 'agent-harness: has no runner-recorded execution provenance')
    const replayReport = harness([{ id: 'GC-01' }, { id: 'GC-02' }], { mode: 'replay' })
    blocked(build({ harnessJson: replayReport }), 'the runner ran the composed runtime, but the report is not an injected run of it')
    blocked(build({ harness: fromHarness(goodHarness(), runOf('agent-harness', EXEC.replay), CAT) }), 'the runner replayed recordings, but the report says injected')
  })

  it('a report for another commit, or another catalogue, blocks', () => {
    blocked(build({ harness: fromHarness(harness([{ id: 'GC-01' }, { id: 'GC-02' }], { commit: OTHER }), runOf('agent-harness', EXEC.composed), CAT) }), 'the report is for fedcba987654, not 0123456789ab')
    blocked(build({ harness: fromHarness(harness([{ id: 'GC-01' }, { id: 'GC-02' }], { golden: { sha256: 'd'.repeat(64) } }), runOf('agent-harness', EXEC.composed), CAT) }), 'the report ran another catalogue than the pinned')
  })
})

describe('C08-5 the defect register fails closed', () => {
  it('a missing or unreadable register blocks', () => {
    blocked(build({}, { register: loadRegister(null) }), 'the defect register is missing or unreadable')
  })

  it('invalid JSON blocks', () => {
    blocked(build({}, { register: loadRegister('{ "defects": [') }), 'the defect register is not valid JSON')
  })

  it('a malformed entry is reported and blocks, never dropped', () => {
    const reg = parseRegister({ defects: [{ id: 'D-1', severity: 'urgent', status: 'open', area: 'a', owner: 'o', summary: 's', foundBy: 'f' }], limitations: ['x'] })
    expect(reg).toMatchObject({ ok: true, defects: [], problems: ['defect D-1 is malformed (severity)'] })
    blocked(build({}, { register: reg }), 'register: defect D-1 is malformed (severity)')
    expect(parseRegister({ defects: [{}, 'x'], limitations: ['x'] })).toMatchObject({ problems: ['defect entry 0 is malformed (id, severity, status, area, owner, summary, foundBy)', 'defect entry 1 is not an object'] })
    expect(parseRegister({ defects: [] })).toEqual({ ok: false, reason: 'the defect register has no valid limitations list' })
  })

  it('an open critical defect blocks; fixed, accepted and non-critical do not', () => {
    const d = (id: string, severity: string, status: string) => ({ id, severity, status, area: 'a', owner: 'o', summary: `defect ${id}`, foundBy: 'f' })
    blocked(build({}, { register: parseRegister({ defects: [d('D-1', 'critical', 'open')], limitations: ['x'] }) }), 'open critical defect D-1: defect D-1')
    expect(build({}, { register: parseRegister({ defects: [d('D-1', 'critical', 'fixed'), d('D-2', 'critical', 'accepted'), d('D-3', 'serious', 'open')], limitations: ['x'] }) }).verdict).toBe('approved')
  })

  it('an expected failure must reference an open, registered defect', () => {
    const pinned = (note?: string) => fromPlaywright(playwright([...FULL_BROWSER, { title: 'skip link', expectedStatus: 'failed', note }]), runOf('browser', EXEC.composedBrowser))
    blocked(build({ browser: pinned() }), 'expected failure "skip link" does not reference a registered defect')
    blocked(build({ browser: pinned('known defect D-07-9: unregistered') }), 'does not reference a registered defect')
    expect(build({ browser: pinned('known defect D-07-2: the skip link navigates') }).verdict).toBe('approved')
  })

  it('a defect marked fixed while its test still fails as expected is a contradiction', () => {
    const reg: RegisterLoad = { ok: true, defects: [{ id: 'D-07-2', severity: 'moderate', status: 'fixed', area: 'router', owner: 'Mridhul', summary: 'skip link routes', foundBy: 'C-07' }], limitations: ['x'], problems: [] }
    const p = fromPlaywright(playwright([...FULL_BROWSER, { title: 'skip link', expectedStatus: 'failed', note: 'known defect D-07-2' }]), runOf('browser', EXEC.composedBrowser))
    blocked(build({ browser: p }, { register: reg }), 'contradictory: D-07-2 is fixed, but "skip link" still fails as expected')
  })

  it('a duplicated defect id blocks', () => {
    const d = { id: 'D-1', severity: 'minor', status: 'open', area: 'a', owner: 'o', summary: 's', foundBy: 'f' }
    blocked(build({}, { register: parseRegister({ defects: [d, d], limitations: ['x'] }) }), 'register: defect D-1 is registered twice')
  })

  it('the committed register is valid', () => {
    const reg = loadRegister(readFileSync(new URL('./register.json', import.meta.url), 'utf8'))
    expect(reg.ok).toBe(true)
    if (reg.ok) {
      expect(reg.problems).toEqual([])
      expect(reg.defects.map((d) => d.id)).toEqual(['D-07-1', 'D-07-2', 'D-07-3', 'D-07-4'])
    }
  })
})

describe('C08-6 measurements and provenance are preserved, in JSON and Markdown', () => {
  it('recording hashes, dataset identity, model, prompt and fixture metadata are kept (declarations unverified)', () => {
    const hj = harness([
      { id: 'GC-01', recording: { file: 'GC-01.json', sha256: 'a'.repeat(64), declared: { model: 'mock-model-1', promptVersion: 'p3', fixtureVersion: 'f2', datasetVersion: 'synthetic.local-02134.fy2026' } } },
      { id: 'GC-02' },
    ], { mode: 'replay', datasetVersion: 'synthetic.local-02134.fy2026' })
    const s = fromHarness(hj, runOf('agent-harness', EXEC.replay), CAT)
    expect(s.metrics.recordings).toBe('GC-01: sha256 aaaaaaaaaaaaaaaa, declared (unverified) model mock-model-1, promptVersion p3, fixtureVersion f2, datasetVersion synthetic.local-02134.fy2026')
    expect(s.metrics.datasetVersion).toBe('synthetic.local-02134.fy2026')
    const md = toMarkdown(build({ harnessJson: hj, harness: s }))
    expect(md).toContain('- Recordings: GC-01: sha256 aaaaaaaaaaaaaaaa, declared (unverified) model mock-model-1')
    expect(md).toContain('- Dataset: synthetic.local-02134.fy2026 (single)')
  })

  it('token and spend coverage are kept per direction; unknown is unknown', () => {
    const hj = harness([{ id: 'GC-01' }, { id: 'GC-02' }], {}, {
      costUsd: null,
      cost: { casesReporting: 0, cases: 2, coverage: 'none' },
      tokens: { casesReporting: 0, cases: 2, coverage: 'none', input: 100, output: null, inputCoverage: { coverage: 'partial' }, outputCoverage: { coverage: 'none' } },
    })
    const r = build({ harnessJson: hj })
    const m = r.suites.find((s) => s.id === 'agent-harness')!.metrics
    expect(m).toMatchObject({ costUsd: null, costCoverage: 'none', inputTokens: 100, outputTokens: null, inputTokenCoverage: 'partial', outputTokenCoverage: 'none' })
    const md = toMarkdown(r)
    expect(md).toContain('- Cost: not measured (coverage: none)')
    expect(md).toContain('- Tokens: input 100 (coverage partial), output unknown (coverage none)')
    expect(r.incomplete.join('\n')).toContain('cost none coverage: 0 of 2 cases measured')
    expect(r.verdict).toBe('incomplete')
  })

  it('latency is unknown when nothing ran, never zero; playback is labelled as playback', () => {
    const notRun = harness([{ id: 'GC-01', status: 'not-run' }, { id: 'GC-02', status: 'not-run' }], { mode: 'replay' }, { latencyMs: { kind: 'replay-playback', includesScoring: false, total: 0, max: 0, recordedExecution: { total: null } } })
    const s = fromHarness(notRun, runOf('agent-harness', EXEC.replay, { exitCode: 2 }), CAT)
    expect(s.metrics).toMatchObject({ latencyTotalMs: null, latencyMaxMs: null, recordedExecutionMs: null, latencyKind: 'replay-playback' })
    const md = toMarkdown(build({ harnessJson: notRun, harness: s }))
    expect(md).toContain('- Latency: replay-playback; total unknown, slowest unknown; recorded execution unknown')
    expect(s.notes).toContain('latency is replay playback and evaluation overhead, not execution latency')
  })

  it('expected failures are counted separately from passes, per suite and per area', () => {
    const p = fromPlaywright(playwright([...FULL_BROWSER, { title: 'skip link', expectedStatus: 'failed', note: 'known defect D-07-2' }]), runOf('browser', EXEC.composedBrowser))
    expect(p.totals).toEqual({ tests: 3, passed: 2, failed: 0, pending: 0, expectedFailures: 1 })
    expect(p.areas.find((a) => a.area === 'Browser: assisted mode')).toEqual({ area: 'Browser: assisted mode', tests: 2, passed: 1, failed: 0, pending: 0, expectedFailures: 1 })
    const md = toMarkdown(build({ browser: p }))
    expect(md).toContain('| Browser: assisted mode | 2 | 1 | 0 | 0 | 1 |')
    expect(md).toContain('Expected failures (counted separately, never as passes):')
  })

  it('pending, incomplete and unmeasured results stay visible, and a semantic check that was not performed is not claimed', () => {
    const hj = harness([{ id: 'GC-01', unassessed: ['C-03 prose'] }, { id: 'GC-02', status: 'not-run' }])
    const r = build({ harnessJson: hj, harness: fromHarness(hj, runOf('agent-harness', EXEC.composed, { exitCode: 2 }), CAT) })
    const md = toMarkdown(r)
    expect(md).toContain('- **agent-harness** GC-02 case GC-02: not run')
    expect(md).toContain('1 golden item(s) were not assessed (semantic checks with a mocked critic, or unsupported qualifiers): not passing')
    expect(md).toContain('| golden: every check assessed | **no** |')
    expect(r.verdict).toBe('blocked')
  })

  it('markup in names is shown as text, never rendered', () => {
    const reg: RegisterLoad = { ok: true, defects: [{ id: 'D-1', severity: 'minor', status: 'open', area: 'x', owner: 'o', summary: '<ol role="log"> & more', foundBy: 'f' }], limitations: ['x'], problems: [] }
    const md = toMarkdown(build({}, { register: reg }))
    expect(md).toContain('&lt;ol role="log"&gt; &amp; more')
    expect(md).not.toContain('<ol role')
  })
})

describe('C-08 the candidate itself', () => {
  it('HEAD moving, a dirty tree before or after, an unknown state, or a result for another commit each block', () => {
    blocked(build({}, { candidate: { ...clean, shaAfter: OTHER } }), 'HEAD changed during the evaluation (0123456789ab → fedcba987654)')
    blocked(build({}, { candidate: { ...clean, cleanBefore: false } }), 'the working tree had uncommitted changes when the evaluation started')
    blocked(build({}, { candidate: { ...clean, cleanAfter: false } }), 'the working tree changed during the evaluation')
    blocked(build({}, { candidate: { ...clean, cleanAfter: null } }), 'could not tell whether the working tree stayed clean')
    blocked(build({}, { candidate: { ...clean, shaBefore: null } }), 'the candidate commit is unknown')
    blocked(build({ unit: fromVitest(vitest(FULL_UNIT), runOf('unit', EXEC.none, { sha: OTHER })) }), 'unit: results are for fedcba987654, not the candidate 0123456789ab')
  })

  it('a short SHA matches its full SHA, but not a different commit or a too-short prefix', () => {
    expect(sameCommit(SHA.slice(0, 7), SHA)).toBe(true)
    expect(sameCommit(SHA.slice(0, 6), SHA)).toBe(false)
    expect(sameCommit(OTHER, SHA)).toBe(false)
  })
})
