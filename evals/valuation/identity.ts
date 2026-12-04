import { execFileSync } from 'node:child_process'
import { builtinModules } from 'node:module'
import process from 'node:process'
import { readFile, realpath, stat } from 'node:fs/promises'
import { dirname, extname, relative, resolve, isAbsolute } from 'node:path'
import ts from 'typescript'
import { bytesDigest, canonical, digest } from './data'

const builtins = new Set(builtinModules.map(s => s.replace(/^node:/, '')))
const inside = (root: string, path: string) => { const p = relative(root, path); return p !== '..' && !p.startsWith('../') && !isAbsolute(p) }
/** A conservative superset of the project dependency closure, not a hand-picked list.
 * Every versioned/unignored project file is covered, including tests and documentation. External
 * adapters' literal import/export/require edges are followed recursively. */
export async function sourceSnapshot(root: string, external?: string) {
  root = await realpath(root)
  const listed = execFileSync('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', timeout: 10000 }).split('\0').filter(Boolean)
  const files = new Set(listed.filter(p => !p.startsWith('evals/valuation/results/')).map(p => resolve(root, p)))
  for (const required of ['package.json', 'package-lock.json']) if (!files.has(resolve(root, required))) throw new Error(`Missing dependency identity: ${required}`)
  const externalFiles = new Set<string>(), entry = external ? await realpath(resolve(external)) : null
  const projectEntry = resolve(root, 'evals/valuation/run.ts')
  const queue = [...(files.has(projectEntry) ? [{ path: projectEntry, method: false }] : []), ...(entry ? [{ path: entry, method: true }] : [])]
  while (queue.length) {
    const { path: file, method } = queue.pop()!
    const visitKey = `${file}:${method}`
    if (externalFiles.has(visitKey)) continue
    externalFiles.add(visitKey); files.add(file)
    if (/\.json$/i.test(file)) continue
    const text = await readFile(file, 'utf8'), source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, extname(file).endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    const imports: string[] = []
    const visit = (node: ts.Node) => {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) imports.push(node.moduleSpecifier.text)
      }
      if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(node.expression) && node.expression.text === 'require')) {
        if (node.arguments.length !== 1 || !ts.isStringLiteral(node.arguments[0])) {
          if (method) throw new Error('External adapters require statically declared module dependencies')
        } else imports.push(node.arguments[0].text)
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
    for (const name of imports) {
      if (builtins.has(name.replace(/^node:/, ''))) continue
      let exact: string | null = null
      if (name.startsWith('.') || isAbsolute(name)) {
        const path = resolve(dirname(file), name)
        if (await stat(path).then(s => s.isFile(), () => false)) exact = await realpath(path)
      }
      const resolved = ts.resolveModuleName(name, file, { moduleResolution: ts.ModuleResolutionKind.Bundler, module: ts.ModuleKind.ESNext, allowJs: true, resolveJsonModule: true }, ts.sys).resolvedModule
      if (!exact && !resolved) throw new Error(`Cannot identify adapter dependency ${name}`)
      const path = exact ?? await realpath(resolved!.resolvedFileName)
      if (path.includes('/node_modules/')) {
        if (!inside(await realpath(resolve(root, 'node_modules')).catch(() => resolve(root, 'node_modules')), path)) throw new Error('External package installation is outside the project dependency lock')
        continue // installed package content is represented by package-lock, not attested here
      }
      queue.push({ path, method })
    }
  }
  const hashes: Record<string, string> = {}
  for (const path of [...files].sort()) {
    const key = path === entry ? 'external-method-module' : inside(root, path) ? relative(root, path) : `external:${path}`
    hashes[key] = bytesDigest(await readFile(path))
  }
  return { hashes, codeSha256: digest(hashes), dependencySha256: hashes['package-lock.json'],
    runtime: { node: process.versions.node, platform: process.platform, arch: process.arch },
    coverage: 'all versioned/unignored project files plus literal runner imports and external static module closure; installed dependencies identified by package-lock.json' }
}
export function sameSnapshot(a: Awaited<ReturnType<typeof sourceSnapshot>>, b: Awaited<ReturnType<typeof sourceSnapshot>>) { return canonical(a) === canonical(b) }
