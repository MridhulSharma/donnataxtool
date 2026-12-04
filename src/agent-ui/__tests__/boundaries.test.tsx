/**
 * @vitest-environment happy-dom
 *
 * The lines assisted mode must not cross: manual mode never instantiates it,
 * and nothing in it renders HTML from a string.
 */
import './support/enableAssist'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const spies = vi.hoisted(() => ({ useInvestigation: vi.fn(), httpTransport: vi.fn(), body: vi.fn() }))

vi.mock('../useInvestigation', async (original) => {
  const real = await original<typeof import('../useInvestigation')>()
  return {
    ...real,
    useInvestigation: (...args: Parameters<typeof real.useInvestigation>) => {
      spies.useInvestigation()
      return real.useInvestigation(...args)
    },
  }
})
vi.mock('../httpTransport', async (original) => {
  const real = await original<typeof import('../httpTransport')>()
  return {
    ...real,
    httpTransport: (...args: Parameters<typeof real.httpTransport>) => {
      spies.httpTransport()
      return real.httpTransport(...args)
    },
  }
})
vi.mock('../AssistBody', async (original) => {
  const real = await original<typeof import('../AssistBody')>()
  return {
    default: (props: Parameters<typeof real.default>[0]) => {
      spies.body()
      return real.default(props)
    },
  }
})

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: false, status: 503, json: async () => ({ success: false }) })),
  )
  window.scrollTo = () => undefined
})
afterEach(() => {
  cleanup()
  window.location.hash = ''
})

describe('manual mode', () => {
  it('renders the eight consoles without ever instantiating the agent layer', async () => {
    const { default: App } = await import('../../App')
    window.location.hash = '#/'
    render(<App />)
    await waitFor(() => expect(screen.getByText(/What the city has on record/i)).toBeTruthy(), { timeout: 15_000 })

    expect(screen.getAllByRole('heading', { level: 2 }).length).toBeGreaterThanOrEqual(8)
    expect(spies.body).not.toHaveBeenCalled()
    expect(spies.useInvestigation).not.toHaveBeenCalled()
    expect(spies.httpTransport).not.toHaveBeenCalled()
    expect(screen.queryByRole('log')).toBeNull()
  }, 30_000)

  it('the same spies do fire on #/assist, so the test above is not vacuous', async () => {
    const { default: App } = await import('../../App')
    window.location.hash = '#/assist'
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: /i agree/i }, { timeout: 10_000 }))
    await screen.findByRole('button', { name: /start the check/i }, { timeout: 10_000 })
    expect(spies.body).toHaveBeenCalled()
    expect(spies.useInvestigation).toHaveBeenCalled()
    expect(spies.httpTransport).toHaveBeenCalled()
  })
})

describe('no HTML from strings', () => {
  it('nothing under src/agent-ui uses dangerouslySetInnerHTML, innerHTML or outerHTML', () => {
    // Every source file in the directory, as text, tests excluded (this one names the patterns).
    const sources = import.meta.glob<string>(['../**/*.{ts,tsx}', '!../__tests__/**'], {
      eager: true,
      query: '?raw',
      import: 'default',
    })
    const files = Object.keys(sources)
    expect(files).toContain('../AssistBody.tsx')
    expect(files.length).toBeGreaterThan(5)
    const offenders = files.filter((f) => /dangerouslySetInnerHTML|\.innerHTML|\.outerHTML|insertAdjacentHTML/.test(sources[f]))
    expect(offenders).toEqual([])
  })
})
