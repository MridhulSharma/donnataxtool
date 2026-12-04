/**
 * @vitest-environment happy-dom
 *
 * The privacy copy: the About page and the README carry the same statements,
 * word for word, and neither makes the old unqualified claims.
 */
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import readme from '../../../README.md?raw'
import { AboutPage } from '../../pages/AboutPage'
import { PRIVACY_FACTS } from '../privacy'

afterEach(cleanup)

const flat = (text: string) => text.replace(/\s+/g, ' ')

/** Claims that were true of no build that ships assisted mode. */
const RETIRED = [
  /nothing (a user types|you type) leaves (the|your) browser/i,
  /nothing leaves (the|your) browser/i,
  /there is no backend/i,
  /client-side only, no backend/i,
  /no per-user cost/i,
  /stores nothing about you/i,
]

/** A sentence about no server or nothing leaving must say which mode it is about. */
function unqualified(text: string): string[] {
  return flat(text)
    .split(/(?<=[.:;])\s+/)
    .filter((s) => /no backend|no server\b(?! rewrite)|nothing .{0,40}leaves/i.test(s))
    .filter((s) => !/step-by-step tool|manual mode/i.test(s))
}

describe('privacy copy', () => {
  it('README.md carries every About-page statement verbatim', () => {
    const text = flat(readme)
    for (const fact of PRIVACY_FACTS) expect(text).toContain(fact)
  })

  it('the About page renders every statement', () => {
    render(<AboutPage />)
    const list = screen.getByTestId('privacy-facts')
    const items = within(list).getAllByRole('listitem').map((li) => li.textContent)
    expect(items).toEqual([...PRIVACY_FACTS])
  })

  it('neither README nor the About page makes an unqualified "nothing leaves" or "no backend" claim', () => {
    render(<AboutPage />)
    const about = document.body.textContent ?? ''
    for (const [name, text] of [
      ['README.md', readme],
      ['About', about],
    ] as const) {
      for (const pattern of RETIRED) expect(pattern.test(flat(text)), `${name}: ${pattern}`).toBe(false)
      expect(unqualified(text), name).toEqual([])
    }
  })

  it('no retention period or per-session cost is stated', () => {
    render(<AboutPage />)
    for (const text of [readme, document.body.textContent ?? '']) {
      expect(flat(text)).not.toMatch(/(kept|retained|deleted) (for|after) \d+|\$\d[\d.]* (per|a) session/i)
    }
  })
})
