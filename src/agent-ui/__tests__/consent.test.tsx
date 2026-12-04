/**
 * @vitest-environment happy-dom
 *
 * Consent and clearing. Nothing is sent before the homeowner agrees, in this
 * page's memory only; declining leaves manual mode as it was; clearing
 * forgets everything and cancels a live session; and assisted mode never
 * touches browser storage.
 */
import './support/enableAssist'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AssistPage } from '../AssistPage'
import { recordedTransport, type ScriptItem, type Tick } from '../recordedTransport'
import type { AgentTransport, TransportSession } from '../transport'
import { useInvestigation } from '../useInvestigation'
import { clarification, started, toolStarted } from './support/events'

const fetchSpy = vi.fn(async () => new Response('', { status: 503 }))

beforeAll(async () => {
  window.scrollTo = () => undefined
  await import('../AssistBody')
}, 30_000)
beforeEach(() => {
  fetchSpy.mockClear()
  vi.stubGlobal('fetch', fetchSpy)
  localStorage.clear()
  sessionStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.location.hash = ''
})

function harness(script: readonly ScriptItem[]) {
  const queue: (() => void)[] = []
  const tick: Tick = (step) => void queue.push(step)
  const inner = recordedTransport(script, tick)
  const sessions: TransportSession[] = []
  const transport: AgentTransport = {
    start: vi.fn((request, handlers) => {
      const session = inner.start(request, handlers)
      sessions.push(session)
      return session
    }),
  }
  const runAll = () =>
    act(() => {
      while (queue.length) queue.shift()!()
    })
  return { transport, sessions, runAll }
}

const agreeButton = () => screen.findByRole('button', { name: /i agree/i }, { timeout: 10_000 })

function fillAndStart(parcelId = '0109990000') {
  fireEvent.change(screen.getByLabelText(/parcel id/i), { target: { value: parcelId } })
  const select = screen.getByLabelText(/fiscal year on your tax bill/i) as HTMLSelectElement
  fireEvent.change(select, { target: { value: select.options[1].value } })
  fireEvent.click(screen.getByRole('button', { name: /start the check/i }))
}

describe('consent gate', () => {
  it('makes zero network calls, over the real HTTP transport, until consent is given', async () => {
    // No transport injected: the page builds its own HTTP transport on the stubbed fetch.
    render(<AssistPage />)
    const agree = await agreeButton()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /start the check/i })).toBeNull()
    expect(screen.getByTestId('consent-status').textContent).toMatch(/nothing has been sent/i)

    fireEvent.click(agree)
    expect(fetchSpy).not.toHaveBeenCalled() // agreeing alone sends nothing
    fillAndStart()
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
    const body = JSON.parse(String((fetchSpy.mock.calls[0] as unknown[] as [string, RequestInit])[1].body))
    expect(body).toMatchObject({ type: 'start-investigation', message: null })
  })

  it('states what is sent, where it goes, and that manual mode needs none of it', async () => {
    render(<AssistPage transport={harness([]).transport} />)
    await agreeButton()
    const panel = screen.getByRole('region', { name: /before anything is sent/i })
    const text = panel.textContent ?? ''
    expect(text).toMatch(/parcel ID and fiscal year/i)
    expect(text).toMatch(/answers you choose/i)
    expect(text).toContain('/api/agent')
    expect(text).toMatch(/made-up sample records only/i)
    expect(text).toMatch(/step-by-step tool needs none of this/i)
    expect(text).toMatch(/not saved/i)
  })

  it('declining leaves assisted mode unusable and sends nothing', async () => {
    const h = harness([started(0)])
    render(<AssistPage transport={h.transport} />)
    await agreeButton()
    fireEvent.click(screen.getByRole('button', { name: /do not send anything/i }))

    expect(screen.getByTestId('consent-status').textContent).toMatch(/assisted mode stays off and nothing was sent/i)
    expect(screen.queryByRole('button', { name: /start the check/i })).toBeNull()
    expect(screen.queryByLabelText(/parcel id/i)).toBeNull()
    expect(h.transport.start).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(screen.getAllByRole('link', { name: /step-by-step tool/i }).every((a) => a.getAttribute('href') === '#tool')).toBe(true)
  })

  it('manual mode is unaffected by declining: same app, the eight consoles still render', async () => {
    const { default: App } = await import('../../App')
    window.location.hash = '#/assist'
    render(<App />)
    await agreeButton()
    fireEvent.click(screen.getByRole('button', { name: /do not send anything/i }))
    expect(screen.queryByRole('button', { name: /start the check/i })).toBeNull()

    act(() => {
      window.location.hash = '#/'
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    await waitFor(() => expect(screen.getByText(/What the city has on record/i)).toBeTruthy(), { timeout: 15_000 })
    for (const t of ['Find your property', 'What your property is worth', 'Prepare your application', 'Track your case']) {
      expect(screen.getByRole('heading', { name: new RegExp(t, 'i') })).toBeTruthy()
    }
    expect(screen.queryByRole('region', { name: /before anything is sent/i })).toBeNull()
    // Manual mode never calls the agent endpoint: any fetch it makes is to the city's data portal.
    for (const [url] of fetchSpy.mock.calls as unknown[] as [unknown][]) expect(String(url)).not.toContain('/api/agent')
  }, 30_000)

  it('the hook itself refuses to start without consent, before touching the transport', () => {
    const h = harness([started(0)])
    const { result } = renderHook(() => useInvestigation(h.transport))
    let outcome: ReturnType<typeof result.current.start> | undefined
    act(() => {
      outcome = result.current.start({ parcelId: '0109990000', fiscalYear: 2026 })
    })
    expect(outcome).toEqual({ ok: false, reason: 'no-consent' })
    expect(h.transport.start).not.toHaveBeenCalled()
  })
})

describe('clear session', () => {
  it('cancels a live session and forgets the check, the transcript, the form and the consent', async () => {
    const h = harness([started(0), toolStarted(1), clarification(2)])
    render(<AssistPage transport={h.transport} />)
    fireEvent.click(await agreeButton())
    fillAndStart()
    h.runAll()
    expect(screen.getByRole('log')).toBeTruthy()
    expect(screen.getByRole('heading', { name: /needs an answer from you/i })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /clear this session/i }))

    await h.sessions[0].closed // the live session was cancelled
    h.runAll() // anything still scheduled arrives after the clear, and is ignored
    expect(screen.queryByRole('log')).toBeNull()
    expect(screen.queryByRole('heading', { name: /needs an answer from you/i })).toBeNull()
    expect(screen.queryByLabelText(/parcel id/i)).toBeNull()
    expect(screen.getByTestId('assist-status').textContent).toBe('Nothing checked yet, and nothing sent.')
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: /before anything is sent/i }))

    // Consent is asked again, and the form comes back empty.
    fireEvent.click(await agreeButton())
    expect((screen.getByLabelText(/parcel id/i) as HTMLInputElement).value).toBe('')
    expect(h.transport.start).toHaveBeenCalledTimes(1)
  })

  it('returns the hook to exactly its initial state', () => {
    const h = harness([started(0), toolStarted(1), clarification(2)])
    const { result } = renderHook(() => useInvestigation(h.transport))
    const initial = result.current.state
    act(() => result.current.setConsent('given'))
    act(() => void result.current.start({ parcelId: '0109990000', fiscalYear: 2026 }))
    h.runAll()
    expect(result.current.state.transcript.length).toBeGreaterThan(0)

    act(() => result.current.clear())
    h.runAll()
    expect(result.current.state).toEqual(initial)
    expect(result.current.state.consent).toBe('unasked')
  })
})

describe('browser storage', () => {
  it('a full consent, check and clear writes nothing to localStorage or sessionStorage', async () => {
    const writes = [
      vi.spyOn(Storage.prototype, 'setItem'),
      vi.spyOn(Storage.prototype, 'removeItem'),
      vi.spyOn(Storage.prototype, 'clear'),
    ]
    const h = harness([started(0), toolStarted(1), clarification(2)])
    render(<AssistPage transport={h.transport} />)
    fireEvent.click(await agreeButton())
    fillAndStart()
    h.runAll()
    fireEvent.click(screen.getByRole('button', { name: /clear this session/i }))
    fireEvent.click(await agreeButton())
    fireEvent.click(screen.getByRole('button', { name: /clear this session/i }))

    for (const spy of writes) expect(spy).not.toHaveBeenCalled()
    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBe(0)
  })

  it('no source file under src/agent-ui names localStorage, sessionStorage, indexedDB or cookies', () => {
    const sources = import.meta.glob<string>(['../**/*.{ts,tsx}', '!../__tests__/**'], {
      eager: true,
      query: '?raw',
      import: 'default',
    })
    const files = Object.keys(sources)
    expect(files).toContain('../useInvestigation.ts')
    const offenders = files.filter((f) => /localStorage|sessionStorage|indexedDB|document\.cookie/.test(sources[f]))
    expect(offenders).toEqual([])
  })
})
