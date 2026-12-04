/**
 * The assisted-mode page. A placeholder for now: it states plainly that the
 * assisted mode is not working in this build and sends the reader back to the
 * manual tool, which never depends on this page.
 */
import { Disclaimer } from '../components/Disclaimer'
import { Note, btnPrimary } from '../components/ui'

export function AssistPage() {
  return (
    <div className="flex flex-col gap-7">
      <div className="float float-1">
        <h1 className="m-0 text-[2rem] sm:text-[2.6rem]">Assisted mode</h1>
        <p className="m-0 mt-3 max-w-[60ch] text-[1.05rem] text-muted">
          Assisted mode is a planned way to walk through the same steps with guided questions. It
          is not available in this version of Donna, and nothing on this page sends or stores
          anything.
        </p>
      </div>

      <Note tone="neutral" title="Everything you need is in the step-by-step tool">
        <p className="m-0">
          The step-by-step tool covers every step on its own: finding your property, checking the
          record, estimating its value, the deadline and preparing your application.
        </p>
        <p className="m-0 mt-3">
          <a href="#tool" className={btnPrimary}>
            Go to the step-by-step tool
          </a>
        </p>
      </Note>

      <Disclaimer />
    </div>
  )
}
