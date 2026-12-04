/**
 * @vitest-environment happy-dom
 *
 * The #/assist route: one h1, the way back to the manual tool, and the
 * disclaimer. The manual tool keeps its eight consoles, in order, with the
 * entry point to assisted mode after them.
 */
import './support/enableAssist'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import App from '../../App'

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

describe('#/assist', () => {
  it('renders exactly one h1, a way back to the manual tool, and the disclaimer', () => {
    window.location.hash = '#/assist'
    const { container } = render(<App />)
    expect(container.querySelectorAll('h1')).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Assisted mode')
    expect(screen.getByRole('link', { name: /step-by-step tool/i }).getAttribute('href')).toBe('#tool')
    expect(screen.getByRole('complementary', { name: /legal disclaimer/i })).toBeTruthy()
  })
})

describe('#/', () => {
  it('keeps the eight consoles in order, with the assisted-mode link after them', async () => {
    window.location.hash = '#/'
    const { container } = render(<App />)
    await waitFor(() => expect(screen.getByText(/What the city has on record/i)).toBeTruthy(), {
      timeout: 15_000,
    })
    expect(container.querySelectorAll('h1')).toHaveLength(1)

    const titles = [
      'Find your property',
      'What the city has on record',
      'Your situation',
      'What your property is worth',
      'Exemptions you may be owed',
      'Your filing deadline',
      'Prepare your application',
      'Track your case',
    ]
    const headings = titles.map((t) => screen.getByRole('heading', { name: new RegExp(t, 'i') }))
    for (let i = 1; i < headings.length; i++) {
      expect(headings[i - 1].compareDocumentPosition(headings[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }

    const link = screen.getByRole('link', { name: /read about assisted mode/i })
    expect(link.getAttribute('href')).toBe('#assist')
    const last = headings[headings.length - 1]
    expect(last.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  }, 30_000)
})
