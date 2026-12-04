/**
 * The consent gate. Nothing in assisted mode is sent until the homeowner
 * agrees here, and the agreement lives only in memory for this page.
 * Declining leaves assisted mode off and the step-by-step tool as it was.
 */
import { useEffect, useRef } from 'react'
import { btnPrimary, btnSecondary } from '../../components/ui'
import type { Consent } from '../useInvestigation'

export function ConsentPanel({
  consent,
  serverUrl,
  clears,
  onChoose,
}: {
  consent: Exclude<Consent, 'given'>
  serverUrl: string
  /** How many times the session has been cleared. Each clear moves focus here, so it is not lost. */
  clears: number
  onChoose: (choice: 'given' | 'declined') => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (clears > 0) heading.current?.focus()
  }, [clears])

  return (
    <section aria-labelledby="assist-consent-h" className="rounded-card border-2 border-brand bg-surface p-5 shadow-card sm:p-6">
      <h2 id="assist-consent-h" ref={heading} tabIndex={-1} className="m-0 text-[1.3rem]">
        Before anything is sent
      </h2>
      <dl className="m-0 mt-3 flex max-w-[64ch] flex-col gap-3">
        <div>
          <dt className="font-semibold">What is sent</dt>
          <dd className="m-0">
            The parcel ID and fiscal year you enter, and the answers you choose to Donna’s
            questions. Nothing else: there is no message box.
          </dd>
        </div>
        <div>
          <dt className="font-semibold">Where it goes</dt>
          <dd className="m-0">
            Donna’s assisted-mode server, at <code className="break-all">{serverUrl}</code>. It is a
            demonstration that works on made-up sample records only, and it refuses to pass a case
            about any other records to the AI model service it uses.
          </dd>
        </div>
        <div>
          <dt className="font-semibold">What you can do without it</dt>
          <dd className="m-0">
            Everything. The step-by-step tool needs none of this: it runs in your browser and sends
            nothing to Donna.
          </dd>
        </div>
      </dl>
      <p className="m-0 mt-3 max-w-[64ch] text-[0.95rem] text-muted">
        Your answer applies to this page only. It is not saved, and clearing the session forgets it.
      </p>

      <p role="status" className="m-0 mt-3" data-testid="consent-status">
        {consent === 'declined'
          ? 'You chose not to send anything. Assisted mode stays off and nothing was sent.'
          : 'Nothing has been sent.'}
      </p>

      <p className="m-0 mt-4 flex flex-wrap gap-2">
        <button type="button" className={btnPrimary} onClick={() => onChoose('given')}>
          I agree: send my details for this check
        </button>
        {consent === 'declined' ? (
          <a href="#tool" className={btnSecondary}>
            Use the step-by-step tool
          </a>
        ) : (
          <button type="button" className={btnSecondary} onClick={() => onChoose('declined')}>
            No, do not send anything
          </button>
        )}
      </p>
    </section>
  )
}
