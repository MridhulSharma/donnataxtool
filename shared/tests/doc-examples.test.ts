/**
 * Every ```ts block in the three contract documents is compiled here, against
 * the real contracts, with strict settings. A copyable example that does not
 * type-check fails the build (audit N4). Blocks are compiled in memory: imports
 * of shared/contracts or shared/fixtures, at any relative depth, are pointed
 * at the real modules.
 *
 * Every ```json block must be valid JSON, and any that names a contract version
 * must name the current one.
 */
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import contractsDoc from '../../docs/AGENT_CONTRACTS.md?raw'
import handoffDoc from '../../docs/AGENT_HANDOFF.md?raw'
import mappingDoc from '../../docs/AGENT_TOOL_MAPPING.md?raw'
import { CONTRACT_VERSION } from '../contracts'

const DOCS = { AGENT_CONTRACTS: contractsDoc, AGENT_HANDOFF: handoffDoc, AGENT_TOOL_MAPPING: mappingDoc }
const ROOT = ts.sys.getCurrentDirectory()

// Fences may be indented (a block inside a list item); the indent is kept, which TypeScript ignores.
const blocks = (text: string, lang: string) =>
  [...text.matchAll(new RegExp('^[ \\t]*```' + lang + '\\n([\\s\\S]*?)^[ \\t]*```', 'gm'))].map((m) => m[1])

describe('documentation examples', () => {
  const files = new Map<string, string>()
  for (const [doc, text] of Object.entries(DOCS)) {
    blocks(text, 'ts').forEach((code, i) => {
      const rewritten = code.replace(/(['"])(?:\.\.?\/)+shared\/(contracts|fixtures)\1/g, `'${ROOT}/shared/$2'`)
      files.set(`${ROOT}/__doc_examples__/${doc}.${i + 1}.ts`, rewritten)
    })
  }

  it('there are examples to check, including indented ones', () => {
    expect(files.size).toBeGreaterThanOrEqual(12)
    expect([...files.values()].some((code) => code.includes('approvedExplanation'))).toBe(true)
  })

  it('every TypeScript example type-checks against the contracts', () => {
    const options: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2023,
      lib: ['lib.es2023.d.ts', 'lib.dom.d.ts'],
      types: [],
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      moduleDetection: ts.ModuleDetectionKind.Force,
      resolveJsonModule: true,
      allowImportingTsExtensions: true,
      verbatimModuleSyntax: true,
      noEmit: true,
      skipLibCheck: true,
      strict: true,
    }
    const host = ts.createCompilerHost(options)
    const { getSourceFile, fileExists, readFile } = host
    host.getSourceFile = (name, language, ...rest) =>
      files.has(name) ? ts.createSourceFile(name, files.get(name)!, language) : getSourceFile.call(host, name, language, ...rest)
    host.fileExists = (name) => files.has(name) || fileExists.call(host, name)
    host.readFile = (name) => files.get(name) ?? readFile.call(host, name)

    const program = ts.createProgram([...files.keys()], options, host)
    const problems = ts
      .getPreEmitDiagnostics(program)
      .filter((d) => d.file && files.has(d.file.fileName))
      .map((d) => {
        const { line } = d.file!.getLineAndCharacterOfPosition(d.start ?? 0)
        return `${d.file!.fileName.replace(`${ROOT}/__doc_examples__/`, '')}:${line + 1} ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`
      })
    expect(problems).toEqual([])
  }, 60_000)

  it('every JSON example parses and names the current contract version', () => {
    let count = 0
    for (const text of Object.values(DOCS)) {
      for (const block of blocks(text, 'json')) {
        const value = JSON.parse(block)
        if (value && typeof value === 'object' && 'contractVersion' in value) expect(value.contractVersion).toBe(CONTRACT_VERSION)
        count++
      }
    }
    expect(count).toBeGreaterThan(0)
  })

  it('no document still advertises the unpublished 0.1 draft as current', () => {
    for (const text of Object.values(DOCS)) expect(text).not.toMatch(/contractVersion['"]?:\s*['"]0\.1['"]/)
  })
})
