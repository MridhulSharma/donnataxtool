/**
 * What has happened so far, one entry per event, in order. A polite log: a
 * screen reader hears each new entry once, as it is added.
 *
 * Untrusted text (permit descriptions and the like) is rendered as a React
 * text child, which can only ever be text. Nothing here sets HTML.
 */
import type { AnalysisMode, Evidence } from '../../../shared/contracts'
import { fiscalYearLabel, prettyDate, titleCase } from '../../lib/format'
import type { TranscriptEntry } from '../useInvestigation'
import {
  ERROR_WORDS,
  EVIDENCE_WORDS,
  OUTCOME_WORDS,
  PROVENANCE_WORDS,
  QUESTION_WORDS,
  TOOL_WORDS,
  MODE_WORDS,
  evidenceSentence,
  startedWords,
  statements,
} from '../words'

/** The fiscal year and the mode, named in words, never by colour. */
function Started({ fy, mode, asOf }: { fy: number; mode: AnalysisMode; asOf: string }) {
  const [first, ...rest] = startedWords(fy, mode, asOf)
  return (
    <>
      <p className="m-0">
        <strong>{MODE_WORDS[mode]}.</strong> {first}
      </p>
      {rest.map((line) => (
        <p key={line} className="m-0 mt-2">
          {line}
        </p>
      ))}
    </>
  )
}

export function Transcript({ entries }: { entries: readonly TranscriptEntry[] }) {
  return (
    // The log role sits on a wrapper: on the <ol> itself it would replace the
    // list role and leave every <li> outside a list.
    <div role="log" aria-live="polite" aria-relevant="additions" aria-label="What Donna has done so far">
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {entries.map((entry) => (
          <li key={entry.key} className="rounded-xl border border-lines bg-paper px-4 py-3 text-[0.95rem]" data-entry={entry.key}>
            <Entry entry={entry} entries={entries} />
          </li>
        ))}
      </ol>
    </div>
  )
}

function Entry({ entry, entries }: { entry: TranscriptEntry; entries: readonly TranscriptEntry[] }) {
  if (entry.kind === 'answer') return <p className="m-0"><strong>You answered:</strong> {answerWords(entry, entries)}</p>
  const e = entry.event
  switch (e.type) {
    case 'investigation-started':
      return <Started fy={e.requestedFiscalYear} mode={e.analysisMode} asOf={e.asOf} />
    case 'tool-started':
      return <p className="m-0">{TOOL_WORDS[e.tool]}…</p>
    case 'tool-completed':
      return <p className="m-0">{TOOL_WORDS[e.tool]}: {OUTCOME_WORDS[e.outcome]}.</p>
    case 'clarification-required':
      return <p className="m-0">Donna asked: {QUESTION_WORDS[e.question.kind]}</p>
    case 'evidence-collected':
      return (
        <>
          <p className="m-0">{evidenceSentence(e.evidence)} This is evidence, not a conclusion.</p>
          <ul className="m-0 mt-2 flex list-none flex-col gap-1 p-0">
            {e.evidence.map((item) => (
              <EvidenceItem key={item.evidenceId} item={item} />
            ))}
          </ul>
        </>
      )
    case 'verification-started':
      return <p className="m-0">Checking {statements(e.claimCount)} against the evidence.</p>
    case 'partial-result':
      return (
        <p className="m-0">
          {statements(e.claims.length)} checked and confirmed so far. {statements(e.incomplete.withheldClaimCount)} not
          shown yet.
        </p>
      )
    case 'verified-result':
      return <p className="m-0">Finished. {statements(e.claims.length)} checked and confirmed against the evidence.</p>
    case 'investigation-failed':
      return (
        <p className="m-0">
          <strong>Stopped.</strong> {ERROR_WORDS[e.error.code]} {e.error.retryable ? 'You can try again.' : ''}
        </p>
      )
    case 'investigation-cancelled':
      return (
        <p className="m-0">
          <strong>Stopped</strong> {e.by === 'homeowner' ? 'at your request.' : 'by Donna.'}
        </p>
      )
  }
}

function EvidenceItem({ item }: { item: Evidence }) {
  return (
    <li>
      <span className="font-semibold">[{PROVENANCE_WORDS[item.provenance.kind]}]</span> {EVIDENCE_WORDS[item.type]}
      {item.type === 'permits' && item.data.permits.length > 0 ? (
        <ul className="m-0 mt-1 list-disc pl-6">
          {item.data.permits.map((p, i) => (
            <li key={i}>
              {prettyDate(p.issuedOn)}
              {p.workType ? `: ${p.workType.text}` : ''}
              {p.description ? ` — ${p.description.text}` : ''}
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  )
}

function answerWords(entry: Extract<TranscriptEntry, { kind: 'answer' }>, entries: readonly TranscriptEntry[]): string {
  const a = entry.answer
  switch (a.kind) {
    case 'parcel-choice': {
      const asked = entries.find(
        (x) => x.kind === 'event' && x.event.type === 'clarification-required' && x.event.question.questionId === entry.questionKey,
      )
      const candidate =
        asked?.kind === 'event' && asked.event.type === 'clarification-required'
          ? asked.event.candidates.find((c) => c.parcelId === a.parcelId)
          : undefined
      return candidate ? `${titleCase(candidate.address)}${candidate.zip ? `, ${candidate.zip}` : ''}` : 'the property you chose'
    }
    case 'confirmation':
      return a.confirmed ? 'Yes' : 'No'
    case 'owner-occupancy':
      return a.occupies ? 'Yes, I live here' : 'No, I do not live here'
    case 'fiscal-year':
      return fiscalYearLabel(a.fiscalYear)
    case 'date':
      return prettyDate(a.date)
    case 'decline':
      return 'None of these'
  }
}
