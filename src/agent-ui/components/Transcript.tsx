/**
 * What Donna has found so far, in order: the start, its questions and your
 * answers, the evidence and the result. Progress (tools, checking, how it
 * ended) is in ./Progress. A polite log: a screen reader hears each new entry
 * once, as it is added.
 *
 * Untrusted text (permit descriptions and the like) is rendered as a React
 * text child, which can only ever be text. Nothing here sets HTML.
 */
import type { AgentEventType, AnalysisMode, Evidence } from '../../../shared/contracts'
import { fiscalYearLabel, prettyDate, titleCase } from '../../lib/format'
import type { TranscriptEntry } from '../useInvestigation'
import {
  EVIDENCE_WORDS,
  PROVENANCE_WORDS,
  QUESTION_WORDS,
  MODE_WORDS,
  evidenceSentence,
  startedWords,
  statements,
} from '../words'

/**
 * Events the progress panel (./Progress) shows instead. Leaving them out here
 * keeps a screen reader from hearing each one twice, from two live regions.
 */
const PROGRESS_EVENTS: ReadonlySet<AgentEventType> = new Set<AgentEventType>([
  'tool-started',
  'tool-completed',
  'verification-started',
  'partial-result',
  'investigation-failed',
  'investigation-cancelled',
])

const inTranscript = (entry: TranscriptEntry): boolean =>
  entry.kind === 'answer' || !PROGRESS_EVENTS.has(entry.event.type)

/** The fiscal year and the mode, named in words, never by colour. */
function Started({ fy, mode, asOf }: { fy: number; mode: AnalysisMode; asOf: string }) {
  const [first, ...rest] = startedWords(fy, asOf)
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
  const shown = entries.filter(inTranscript)
  if (shown.length === 0) return null
  return (
    // The log role sits on a wrapper: on the <ol> itself it would replace the
    // list role and leave every <li> outside a list.
    <div role="log" aria-live="polite" aria-relevant="additions" aria-label="What Donna has done so far">
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {shown.map((entry) => (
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
    case 'verified-result':
      return <p className="m-0">Finished. {statements(e.claims.length)} checked and confirmed against the evidence.</p>
    case 'tool-started':
    case 'tool-completed':
    case 'verification-started':
    case 'partial-result':
    case 'investigation-failed':
    case 'investigation-cancelled':
      // Shown by the progress panel; inTranscript() keeps them out of this list.
      return null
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
