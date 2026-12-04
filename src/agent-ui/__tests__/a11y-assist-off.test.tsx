/**
 * @vitest-environment happy-dom
 *
 * #/assist as a production build ships it: VITE_ASSIST_ENABLED unset. The
 * page that explains assisted mode is not available meets the same rules as
 * the rest. Its own file, because the flag is read once, at module load.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import App from '../../App'

beforeAll(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })))
  window.scrollTo = () => undefined
})
afterEach(() => {
  cleanup()
  window.location.hash = ''
})

describe('#/assist with the flag off', () => {
  it('keeps one h1, heading order, the skip link first, and valid lists', () => {
    expect(import.meta.env.VITE_ASSIST_ENABLED).toBeUndefined()
    window.location.hash = '#/assist'
    const { container } = render(<App />)
    expect(screen.getByText(/assisted mode is not available/i)).toBeTruthy()

    expect(container.querySelectorAll('h1')).toHaveLength(1)
    const levels = [...container.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((h) => Number(h.tagName[1]))
    for (let i = 1; i < levels.length; i++) expect(levels[i] - levels[i - 1]).toBeLessThanOrEqual(1)

    const first = container.querySelector('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])')
    expect(first?.textContent).toMatch(/skip to content/i)

    expect(container.querySelectorAll('ol[role], ul[role], li[role]')).toHaveLength(0)
    for (const child of container.querySelectorAll('dl > *')) expect(['DT', 'DD', 'DIV']).toContain(child.tagName)
    expect(container.querySelectorAll('input, select, textarea')).toHaveLength(0)
  })
})
