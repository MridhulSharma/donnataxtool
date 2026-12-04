import type { MouseEvent } from 'react'
import { AssistPage } from './agent-ui/AssistPage'
import { TopBar } from './components/TopBar'
import { useLocation, useRouteEffects } from './lib/router'
import { AboutPage } from './pages/AboutPage'
import { ReviewPage } from './pages/ReviewPage'
import { ToolPage } from './pages/ToolPage'

/**
 * Move focus and the caret to the main content without touching the hash,
 * which the router would otherwise read as an unknown route.
 */
function skipToMain(event: MouseEvent<HTMLAnchorElement>) {
  const main = document.getElementById('main')
  if (!main) return
  event.preventDefault()
  main.focus()
  window.getSelection()?.collapse(main, 0)
}

export default function App() {
  const { route, payload } = useLocation()
  useRouteEffects(route)

  return (
    <>
      {/* First focusable element on the page. The href is the no-JS fallback;
          with JS the click is handled here so the hash router never sees #main. */}
      <a
        href="#main"
        onClick={skipToMain}
        className="sr-only-focusable absolute left-4 top-3 z-50 rounded-full bg-brand px-4 py-2 font-semibold text-[var(--surface)] no-underline"
      >
        Skip to content
      </a>

      {/* Decorative ambient frame. Fixed, non-interactive, below the top bar. */}
      <div className="ambient-edge" aria-hidden="true" />

      <TopBar route={route} />

      <main id="main" tabIndex={-1} className="mx-auto max-w-content px-4 pb-20 pt-8 sm:px-6 sm:pt-12">
        {route === 'about' ? (
          <AboutPage />
        ) : route === 'review' ? (
          <ReviewPage payload={payload} />
        ) : route === 'assist' ? (
          <AssistPage />
        ) : (
          <ToolPage />
        )}
      </main>

      <footer className="border-t border-lines bg-surface">
        <div className="mx-auto max-w-content px-4 py-8 text-[0.9rem] text-muted sm:px-6">
          <p className="m-0">
            Donna is a free, non-commercial tool for Suffolk County, Massachusetts homeowners. It
            keeps no account. The step-by-step tool runs in your browser and sends nothing to
            Donna; assisted mode is a demonstration on sample records and sends nothing until you
            agree. <a href="#about">What leaves your browser</a>.
          </p>
          <p className="m-0 mt-2">
            Assessment figures come from public records published by the City of Boston. Always
            confirm the numbers and dates against your own tax bill.
          </p>
        </div>
      </footer>
    </>
  )
}
