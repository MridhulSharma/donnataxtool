/**
 * @vitest-environment happy-dom
 *
 * Two defects found by the C-07 browser tests:
 *  - D-07-3: when the local records failed to load, the search never finished,
 *    because the local lookup ran before the try whose finally clears it.
 *  - D-07-4: a Fact hint was a <p> inside a <dl> group, where only <dt>, <dd>
 *    and <div> are allowed.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/search', () => ({
  immediateResults: vi.fn(async () => {
    throw new Error('local records failed to load')
  }),
  appendLiveResults: vi.fn(async () => ({ results: [], liveError: null })),
}))

import { Fact } from '../components/Console'
import { FindProperty } from '../consoles/FindProperty'

afterEach(cleanup)

describe('FindProperty when the local records fail to load', () => {
  it('ends the search with a visible error and no permanent "Still searching"', async () => {
    render(<FindProperty selected={null} onSelect={() => undefined} isExample={false} onLoadExample={() => undefined} />)
    fireEvent.change(screen.getByLabelText('Street address'), { target: { value: 'Westford' } })

    const status = screen.getByRole('status')
    await waitFor(() => expect(status.textContent).toMatch(/could not load/i))
    expect(status.textContent).not.toMatch(/still searching/i)
  })
})

describe('Fact', () => {
  it('renders its hint as a second <dd>, so the <dl> group holds no <p>', () => {
    const { container } = render(
      <dl>
        <Fact label="Parcel ID" value="0109990000" hint="Use this on Form 128." />
      </dl>,
    )
    expect(container.querySelectorAll('dl p')).toHaveLength(0)
    const dds = container.querySelectorAll('dl > div > dd')
    expect(dds).toHaveLength(2)
    expect(dds[1].textContent).toBe('Use this on Form 128.')
    for (const child of container.querySelectorAll('dl > div > *')) expect(['DT', 'DD']).toContain(child.tagName)
  })
})
