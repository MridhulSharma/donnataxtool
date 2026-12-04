/**
 * @vitest-environment happy-dom
 *
 * VITE_ASSIST_ENABLED is not set in this file, as in a production build: the
 * flag is off. #/assist explains itself and offers nothing to send, and the
 * eight consoles are unaffected.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const spies = vi.hoisted(() => ({ body: vi.fn() }))
vi.mock('../AssistBody', () => ({
  default: () => {
    spies.body()
    return null
  },
}))

beforeAll(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })))
  window.scrollTo = () => undefined
})
afterEach(() => {
  cleanup()
  spies.body.mockClear()
  vi.mocked(fetch).mockClear()
  window.location.hash = ''
})

describe('assisted mode with the flag off', () => {
  it('the flag really is unset here', () => {
    expect(import.meta.env.VITE_ASSIST_ENABLED).toBeUndefined()
  })

  it('#/assist says it is not available, offers no form, loads no body and sends nothing', async () => {
    const { AssistPage } = await import('../AssistPage')
    render(<AssistPage />)
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByText(/assisted mode is not available in this version of donna/i)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /i agree/i })).toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getByRole('link', { name: /go to the step-by-step tool/i }).getAttribute('href')).toBe('#tool')
    expect(screen.getByRole('link', { name: /see what a reviewer sees/i }).getAttribute('href')).toBe('#/review')
    expect(screen.getByText(/this is legal information, not legal advice/i)).toBeTruthy()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(spies.body).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('a transport passed in does not switch it on', async () => {
    const { AssistPage } = await import('../AssistPage')
    const start = vi.fn()
    render(<AssistPage transport={{ start }} />)
    expect(screen.getByText(/assisted mode is not available/i)).toBeTruthy()
    expect(spies.body).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
  })

  it('the eight consoles render as before', async () => {
    const { default: App } = await import('../../App')
    window.location.hash = '#/'
    render(<App />)
    await waitFor(() => expect(screen.getByText(/What the city has on record/i)).toBeTruthy(), { timeout: 15_000 })
    expect(screen.getAllByRole('heading', { level: 2 }).length).toBeGreaterThanOrEqual(8)
    expect(spies.body).not.toHaveBeenCalled()
  }, 30_000)
})

describe('no secret is read by the client', () => {
  it('src/agent-ui reads only VITE_ASSIST_ENABLED and VITE_AGENT_API_URL, and neither is a secret', () => {
    const sources = import.meta.glob<string>(['../**/*.{ts,tsx}', '!../__tests__/**'], {
      eager: true,
      query: '?raw',
      import: 'default',
    })
    const read = new Set<string>()
    for (const text of Object.values(sources)) {
      for (const m of text.matchAll(/import\.meta\.env\.([A-Z_]+)/g)) read.add(m[1])
    }
    expect([...read].sort()).toEqual(['VITE_AGENT_API_URL', 'VITE_ASSIST_ENABLED'])
  })
})
