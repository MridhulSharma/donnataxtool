/**
 * Server-only secrets: the browser bundle cannot reach the provider, the SDK or a key.
 * Vite bundles from src/ and exposes only VITE_-prefixed variables; the provider reads neither.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

function files(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) files(path, out)
    else if (/\.(ts|tsx|mjs|js)$/.test(entry.name)) out.push(path)
  }
  return out
}

describe('the browser cannot reach the provider', () => {
  it('no browser source imports the SDK, the provider, the HTTP server or anything under server/', () => {
    const offenders = files('src').filter((f) => /from\s+['"](@anthropic-ai\/sdk|[^'"]*\/server\/)/.test(readFileSync(f, 'utf8')))
    expect(offenders).toEqual([])
  })

  it('no source reads an API key from a VITE_ variable', () => {
    const offenders = [...files('src'), ...files('server')].filter((f) => /VITE_[A-Z_]*(ANTHROPIC|API_?KEY|SECRET)/.test(readFileSync(f, 'utf8')) && !f.endsWith('.test.ts'))
    expect(offenders).toEqual([])
  })

  it('the provider never logs', () => {
    const offenders = [...files('server/provider'), ...files('server/http')].filter((f) => !f.endsWith('.test.ts') && /console\.|process\.stdout|process\.stderr/.test(readFileSync(f, 'utf8')))
    expect(offenders).toEqual([])
  })
})
