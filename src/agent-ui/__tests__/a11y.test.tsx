/**
 * @vitest-environment happy-dom
 *
 * Two accessibility defects found by the C-07 browser tests:
 *  - D-07-1: role="log" on the <ol> replaced its list role, orphaning every <li>.
 *  - D-07-2: the skip link's #main was read by the hash router as a route, so on
 *    #/assist, #/about and #/review it opened the step-by-step tool instead.
 */
import './support/enableAssist'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import App from '../../App'
import { Transcript } from '../components/Transcript'
import type { TranscriptEntry } from '../useInvestigation'
import { clarification, started } from './support/events'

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

describe('transcript', () => {
  it('keeps its items inside a list while the log is still a polite live region', () => {
    const entries: TranscriptEntry[] = [
      { key: 'e0', kind: 'event', event: started(0) },
      { key: 'e1', kind: 'event', event: clarification(1) },
    ]
    render(<Transcript entries={entries} />)

    const log = screen.getByRole('log')
    expect(log.getAttribute('aria-live')).toBe('polite')
    expect(log.getAttribute('aria-relevant')).toBe('additions')

    const list = within(log).getByRole('list')
    const items = within(list).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    for (const item of items) expect(item.parentElement).toBe(list)
    expect(list.hasAttribute('role')).toBe(false)
  })
})

describe('skip link', () => {
  it.each(['#/assist', '#/about', '#/review'])('on %s focuses main and leaves the route alone', (hash) => {
    window.location.hash = hash
    render(<App />)
    const heading = screen.getByRole('heading', { level: 1 }).textContent

    const skip = screen.getByRole('link', { name: /skip to content/i })
    expect(skip.getAttribute('href')).toBe('#main')
    fireEvent.click(skip)

    expect(document.activeElement).toBe(document.getElementById('main'))
    expect(window.location.hash).toBe(hash)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(heading)
  })
})
