/**
 * #/assist. This file is the light shell: the heading, the way back to the
 * manual tool, the review path and the disclaimer. The interactive part is
 * loaded lazily, so neither it nor the contracts it needs reach the manual
 * tool's first paint.
 *
 * Assisted mode needs a backend. A static build has none, so unless one is
 * configured (VITE_AGENT_API_URL) or this is a dev server (which proxies to
 * the synthetic mock), the page says it is not available instead of offering
 * a form that cannot work.
 */
import { Suspense, lazy } from 'react'
import { Disclaimer } from '../components/Disclaimer'
import { Note, btnPrimary, btnSecondary } from '../components/ui'
import type { AgentTransport } from './transport'

const AssistBody = lazy(() => import('./AssistBody'))

function backendConfigured(): boolean {
  const url: unknown = import.meta.env.VITE_AGENT_API_URL
  return import.meta.env.DEV || (typeof url === 'string' && url !== '')
}

export function AssistPage({ transport }: { transport?: AgentTransport }) {
  const available = transport !== undefined || backendConfigured()
  return (
    <div className="flex flex-col gap-7">
      <div className="float float-1">
        <h1 className="m-0 text-[2rem] sm:text-[2.6rem]">Assisted mode</h1>
        <p className="m-0 mt-3 max-w-[60ch] text-[1.05rem] text-muted">
          A demonstration on made-up sample records: give Donna a parcel ID and it looks through the
          records step by step, asking you when it needs something. You make every decision. The
          step-by-step tool covers the same ground with real records and never depends on this page.
        </p>
      </div>

      {available ? (
        <Suspense fallback={<p role="status" className="m-0">Loading assisted mode…</p>}>
          <AssistBody transport={transport} />
        </Suspense>
      ) : (
        <Note tone="neutral" title="Assisted mode is not available in this version of Donna">
          <p className="m-0">Nothing on this page sends or stores anything.</p>
        </Note>
      )}

      <Note tone="neutral" title="Everything you need is in the step-by-step tool">
        <p className="m-0">
          The step-by-step tool covers every step on its own: finding your property, checking the
          record, estimating its value, the deadline and preparing your application.
        </p>
        <p className="m-0 mt-3 flex flex-wrap gap-2">
          <a href="#tool" className={btnPrimary}>
            Go to the step-by-step tool
          </a>
          <a href="#/review" className={btnSecondary}>
            See what a reviewer sees
          </a>
        </p>
        <p className="m-0 mt-3">
          Before you file, have a navigator or clinic review your application. Step 07 of the
          step-by-step tool makes the link you send them.
        </p>
      </Note>

      <Disclaimer />
    </div>
  )
}
