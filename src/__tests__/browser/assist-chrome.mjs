#!/usr/bin/env node
/**
 * Layout, focus-ring, contrast, reduced-motion and theme checks for #/assist,
 * run in real headless Chrome over the DevTools protocol. happy-dom has no
 * layout engine, no :focus-visible and no computed cascade, so none of these
 * can be checked there. Not part of `npm test`: it needs Chrome and starts
 * servers. Results are recorded in docs/ACCESSIBILITY_CHECKS.md.
 *
 *   npm run build                    # not required: this builds its own flag-off copy
 *   node src/__tests__/browser/assist-chrome.mjs [out.json]
 *
 * Starts, in turn: the real offline runtime (server/main.ts --synthetic-demo)
 * and the Vite dev server (assisted mode on); then the synthetic mock for the
 * all-rejected state, which the runtime cannot produce on demand; then a
 * production build with the flag off, under `vite preview`. Ports 5173, 5174
 * and 4173 must be free. CHROME may name the Chrome binary.
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const VITE = join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js')
const CHROME =
  process.env.CHROME ??
  ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => existsSync(p))
if (!CHROME) throw new Error('Chrome not found: set CHROME to its path')
const OUT = process.argv[2] ?? join(tmpdir(), 'assist-chrome.json')
const TMP = mkdtempSync(join(tmpdir(), 'assist-chrome-'))
const DEV = 'http://127.0.0.1:5173/donnataxtool/#/assist'
const PREVIEW = 'http://127.0.0.1:4173/donnataxtool/#/assist'
const PARCEL = '9900010101'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const children = []
function start(args, env = {}) {
  const child = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: 'ignore' })
  children.push(child)
  return child
}
async function waitFor(url, ok = (r) => r.status < 500) {
  for (let i = 0; i < 120; i++) {
    try {
      if (ok(await fetch(url, { method: 'GET' }))) return
    } catch {
      /* not up yet */
    }
    await sleep(250)
  }
  throw new Error(`${url} never came up`)
}
async function stop(child) {
  child.kill()
  await new Promise((r) => (child.exitCode !== null ? r() : child.once('exit', r)))
}

/* ---------------------------------------------------------------- CDP */

const chrome = spawn(
  CHROME,
  ['--headless=new', '--disable-gpu', '--no-first-run', '--hide-scrollbars', '--remote-debugging-port=9334', `--user-data-dir=${join(TMP, 'profile')}`, 'about:blank'],
  { stdio: 'ignore' },
)
let targets
for (let i = 0; i < 60 && !targets; i++) {
  try {
    targets = await (await fetch('http://127.0.0.1:9334/json/list')).json()
  } catch {
    await sleep(250)
  }
}
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r))
let seq = 0
const pending = new Map()
let rewrite = null // (url) => url, applied to agent requests through Fetch.requestPaused
ws.addEventListener('message', (m) => {
  const d = JSON.parse(m.data)
  if (d.id && pending.has(d.id)) {
    const { ok, fail } = pending.get(d.id)
    pending.delete(d.id)
    if (d.error) fail(new Error(`${d.error.message}`))
    else ok(d.result)
  }
  if (d.method === 'Fetch.requestPaused') {
    const url = rewrite ? rewrite(d.params.request.url) : d.params.request.url
    send('Fetch.continueRequest', { requestId: d.params.requestId, url })
  }
})
const send = (method, params = {}) =>
  new Promise((ok, fail) => {
    const id = ++seq
    pending.set(id, { ok, fail })
    ws.send(JSON.stringify({ id, method, params }))
  })
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result.value
}
async function until(expression, what, ms = 20_000) {
  for (let t = 0; t < ms; t += 200) {
    if (await evaluate(expression)) return
    await sleep(200)
  }
  throw new Error(`timed out waiting for ${what}`)
}
await send('Runtime.enable')
await send('Page.enable')
await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/agent*' }] })

async function viewport(width, scale) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: scale, mobile: false })
  await sleep(300)
}
async function theme(name) {
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: name === 'os-dark' ? 'dark' : 'light' }] })
  await evaluate(
    name === 'forced-dark' ? `document.documentElement.setAttribute('data-theme','dark')` : `document.documentElement.removeAttribute('data-theme')`,
  )
  // Colours transition for 150ms; measuring sooner reads a colour half way between two themes.
  await sleep(600)
}
async function open(url) {
  await viewport(1280, 1)
  await theme('light')
  // A navigation to the same URL with the same hash would not reload, and would keep the last state.
  await send('Page.navigate', { url: 'about:blank' })
  await sleep(200)
  await send('Page.navigate', { url })
  await until(`!!document.querySelector('main h1')`, 'the page')
  await until(`!document.body.innerText.includes('Loading assisted mode')`, 'the assisted-mode body')
}
const clickButton = (name) =>
  evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(name)})); b.click(); return true })()`)
const status = `(document.querySelector('[data-testid=assist-status]')?.textContent ?? '')`

/* ------------------------------------------------------------ the checks */

/** Horizontal overflow at a width and scale, and the elements that stick out. */
async function overflow() {
  return evaluate(`(() => {
    const d = document.documentElement
    const out = [...document.querySelectorAll('main *, header *, footer *')]
      .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > d.clientWidth + 0.5 })
      .slice(0, 5).map((e) => e.tagName.toLowerCase() + (e.className ? '.' + String(e.className).split(' ')[0] : '') + ' right=' + Math.round(e.getBoundingClientRect().right))
    return { scrollWidth: d.scrollWidth, clientWidth: d.clientWidth, ok: d.scrollWidth <= d.clientWidth, offenders: out }
  })()`)
}

/** In-page colour helpers: any CSS colour to [r,g,b,a] through a canvas, composition, luminance. */
const COLOUR = `
  const cv = document.createElement('canvas'); cv.width = cv.height = 1
  const cx = cv.getContext('2d', { willReadFrequently: true })
  const rgba = (c) => { cx.clearRect(0,0,1,1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0,0,1,1); const [r,g,b,a] = cx.getImageData(0,0,1,1).data; return [r,g,b,a/255] }
  const over = (top, under) => { const a = top[3] + under[3]*(1-top[3]); if (a === 0) return [0,0,0,0]; return [0,1,2].map((i) => (top[i]*top[3] + under[i]*under[3]*(1-top[3]))/a).concat(a) }
  const lum = ([r,g,b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v/12.92 : ((v+0.055)/1.055)**2.4 }; return 0.2126*f(r)+0.7152*f(g)+0.0722*f(b) }
  const ratio = (x, y) => { const [a, b] = [lum(x), lum(y)].sort((p, q) => q - p); return (a + 0.05)/(b + 0.05) }
  const hex = (c) => '#' + c.slice(0,3).map((v) => Math.round(v).toString(16).padStart(2,'0')).join('')
  /** The backdrop an element's text sits on: background layers composited up to the canvas. */
  const backdrop = (el) => {
    const layers = []; let image = false
    for (let e = el; e; e = e.parentElement) {
      const s = getComputedStyle(e)
      if (s.backgroundImage !== 'none') image = true
      const c = rgba(s.backgroundColor); if (c[3] > 0) layers.push(c)
      if (c[3] >= 1) break
    }
    let bg = [255,255,255,1]
    for (const l of layers.reverse()) bg = over(l, bg)
    return { bg, image }
  }`

/** Every visible text run on the page: its colour, its backdrop and the ratio between them. */
async function contrast() {
  return evaluate(`(() => { ${COLOUR}
    const rows = []
    for (const el of document.querySelectorAll('body *')) {
      const own = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).map((n) => n.textContent.trim()).join(' ')
      if (!own) continue
      const r = el.getBoundingClientRect(); const s = getComputedStyle(el)
      if (r.width <= 1 || r.height <= 1 || s.visibility === 'hidden' || s.display === 'none') continue
      if (el.closest('.sr-only, .sr-only-focusable:not(:focus)')) continue
      let alpha = 1; for (let e = el; e; e = e.parentElement) alpha *= Number(getComputedStyle(e).opacity)
      const { bg, image } = backdrop(el)
      const c = rgba(s.color); const fg = over([c[0],c[1],c[2],c[3]*alpha], bg)
      const px = parseFloat(s.fontSize); const bold = Number(s.fontWeight) >= 700
      const large = px >= 24 || (bold && px >= 18.66)
      rows.push({ fg: hex(fg), bg: hex(bg), ratio: Math.floor(ratio(fg, bg)*100)/100, large, disabled: !!el.closest(':disabled'), image, text: own.slice(0, 48), tag: el.tagName.toLowerCase() })
    }
    return rows
  })()`)
}

/** WCAG 1.4.11: a text field's border against what surrounds it, the only edge that shows where to type. */
async function controls() {
  return evaluate(`(() => { ${COLOUR}
    return [...document.querySelectorAll('input:not([type=radio]):not([type=checkbox]), select, textarea')]
      .filter((e) => e.getBoundingClientRect().width > 0)
      .map((e) => { const s = getComputedStyle(e); const around = backdrop(e.parentElement).bg
        return { name: e.labels?.[0]?.textContent?.trim() ?? e.getAttribute('aria-labelledby') ?? e.tagName, border: hex(over(rgba(s.borderTopColor), around)), around: hex(around), width: s.borderTopWidth,
          ratio: Math.floor(ratio(over(rgba(s.borderTopColor), around), around)*100)/100 } })
  })()`)
}

/** Tab through the page from the top; for each stop, the ring Chrome actually paints. */
async function rings() {
  await evaluate(`(document.activeElement && document.activeElement.blur(), window.scrollTo(0,0), true)`)
  const stops = []
  const seen = new Set()
  for (let i = 0; i < 120; i++) {
    for (const type of ['rawKeyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 })
    }
    const s = await evaluate(`(() => { ${COLOUR}
      const e = document.activeElement
      if (!e || e === document.body) return null
      const path = []; for (let n = e; n && n !== document.body; n = n.parentElement) path.unshift(n.tagName + ':' + [...n.parentElement.children].indexOf(n))
      const st = getComputedStyle(e)
      const width = parseFloat(st.outlineWidth)
      const outline = st.outlineStyle !== 'none' && width > 0
      const shadow = st.boxShadow !== 'none'
      // The ring sits outside the element (outline-offset), so it is measured against the parent's backdrop.
      const ringRatio = outline ? Math.floor(ratio(over(rgba(st.outlineColor), backdrop(e.parentElement).bg), backdrop(e.parentElement).bg)*100)/100 : null
      return { key: path.join('/'), name: (e.getAttribute('aria-label') || e.textContent || e.id || e.tagName).trim().replace(/\\s+/g,' ').slice(0, 50), tag: e.tagName.toLowerCase(),
        focusVisible: e.matches(':focus-visible'), outline: outline ? st.outlineStyle + ' ' + st.outlineWidth + ' ' + st.outlineColor : 'none', shadow: shadow ? st.boxShadow.slice(0, 60) : 'none', ringRatio, ok: outline || shadow }
    })()`)
    if (!s) continue
    // Back at the first stop: Tab has left the page and come round again, so nothing held it.
    if (seen.has(s.key)) return { stops, wrapped: s.key === stops[0].key }
    seen.add(s.key)
    stops.push(s)
  }
  return { stops, wrapped: false }
}

/** Every animation and transition, with prefers-reduced-motion reduce and without. */
async function motion(reduce) {
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }] })
  await sleep(150)
  const r = await evaluate(`(() => {
    const secs = (v) => Math.max(...v.split(',').map((x) => x.trim().endsWith('ms') ? parseFloat(x)/1000 : parseFloat(x)))
    const moving = []
    for (const el of document.querySelectorAll('*')) for (const pseudo of [null, '::before', '::after']) {
      const s = getComputedStyle(el, pseudo)
      const anim = s.animationName !== 'none' ? secs(s.animationDuration) : 0
      const trans = s.transitionProperty !== 'none' ? secs(s.transitionDuration) : 0
      if (anim > 0.001 || trans > 0.001) moving.push((el.className ? String(el.className).split(' ')[0] : el.tagName) + (pseudo ?? '') + ' anim=' + anim + 's trans=' + trans + 's')
    }
    return { count: moving.length, sample: [...new Set(moving)].slice(0, 6) }
  })()`)
  await send('Emulation.setEmulatedMedia', { features: [] })
  return r
}

/** The token values each theme state resolves to. */
async function tokens() {
  return evaluate(`(() => { const s = getComputedStyle(document.documentElement); return Object.fromEntries(['--paper','--surface','--ink','--muted','--brand','--ring'].map((t) => [t, s.getPropertyValue(t).trim()])) })()`)
}

const VIEWPORTS = [
  { label: '320px, 100%', width: 320, scale: 1 },
  { label: '320px, 200% scale', width: 320, scale: 2 },
  { label: '1280px window at 200% zoom (640 CSS px, scale 2)', width: 640, scale: 2 },
]
const THEMES = ['light', 'os-dark', 'forced-dark']
const results = { ranAt: new Date().toISOString(), chrome: (await send('Browser.getVersion')).product, states: {} }

async function record(state) {
  const r = { overflow: [], contrast: {}, tokens: {}, rings: {}, controls: {}, motion: null }
  for (const v of VIEWPORTS) {
    await viewport(v.width, v.scale)
    r.overflow.push({ viewport: v.label, ...(await overflow()) })
  }
  await viewport(1280, 1)
  for (const t of THEMES) {
    await theme(t)
    r.tokens[t] = await tokens()
    r.contrast[t] = await contrast()
    r.controls[t] = await controls()
    r.rings[t] = await rings()
  }
  await theme('light')
  r.motion = { normal: await motion(false), reduced: await motion(true) }
  results.states[state] = r
  const fails = r.overflow.filter((o) => !o.ok).length
  const walks = Object.values(r.rings)
  const bare = walks.flatMap((w) => w.stops).filter((s) => !s.ok || !s.focusVisible).length
  const wraps = walks.every((w) => w.wrapped)
  console.log(`${state}: overflow failures ${fails}, focus stops ${walks[0].stops.length} x 3 themes (${bare} without a ring), Tab wraps ${wraps}`)
}

try {
  /* Real offline runtime + dev server: consent, intake, a question pending, a result. */
  const runtime = start(['--import', 'tsx', 'server/main.ts', '--synthetic-demo'])
  const dev = start([VITE, '--port', '5173', '--strictPort'])
  await waitFor('http://127.0.0.1:5174/api/agent', (r) => r.status === 405)
  await waitFor('http://127.0.0.1:5173/donnataxtool/')

  await open(DEV)
  await record('consent gate')

  await clickButton('I agree')
  await until(`!!document.getElementById('assist-start-h')`, 'the intake form')
  await record('intake')

  await evaluate(`(() => {
    const set = (el, v) => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, v); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })) }
    const form = document.querySelector('#assist-start-h').parentElement.querySelector('form')
    set(form.querySelector('input'), ${JSON.stringify(PARCEL)})
    const sel = form.querySelector('select'); set(sel, sel.options[1].value)
    form.requestSubmit(); return true
  })()`)
  await until(`document.body.innerText.includes('Donna needs an answer from you')`, 'the first question')
  results.focusOnQuestion = await evaluate(`document.activeElement?.textContent?.trim()`)
  await record('mid-investigation (question pending, real runtime)')

  await clickButton('Yes')
  await until(`!!document.querySelector('main select[aria-labelledby]')`, 'the fiscal-year question')
  await evaluate(`(() => { const sel = document.querySelector('main select[aria-labelledby]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, sel.options[1].value); sel.dispatchEvent(new Event('change', { bubbles: true })); sel.form.requestSubmit(); return true })()`)
  await until(`${status}.startsWith('Finished')`, 'the verified result', 30_000)
  results.focusAfterResult = await evaluate(`document.activeElement === document.body ? 'body' : document.activeElement?.tagName + ' ' + document.activeElement?.textContent?.trim().slice(0, 40)`)
  results.resultStatus = await evaluate(status)
  await record('result (real runtime)')

  await stop(runtime)

  /* The synthetic mock for the one state the runtime never produces. */
  const mock = start(['scripts/dev-agent-mock.mjs'], { AGENT_MOCK_DELAY_MS: '50' })
  await waitFor('http://127.0.0.1:5174/api/agent', (r) => r.status === 405 || r.status === 404 || r.status === 400)
  rewrite = (url) => url + (url.includes('?') ? '&' : '?') + 'scenario=rejection'
  await open(DEV)
  await clickButton('I agree')
  await until(`!!document.getElementById('assist-start-h')`, 'the intake form')
  await evaluate(`(() => {
    const set = (el, v) => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, v); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })) }
    const form = document.querySelector('#assist-start-h').parentElement.querySelector('form')
    set(form.querySelector('input'), ${JSON.stringify(PARCEL)})
    const sel = form.querySelector('select'); set(sel, sel.options[1].value)
    form.requestSubmit(); return true
  })()`)
  await until(`${status}.startsWith('Ended')`, 'the all-rejected ending')
  results.rejectedStatus = await evaluate(status)
  await record('all claims rejected (mock)')
  rewrite = null
  await stop(mock)
  await stop(dev)

  /* A production build, flag off, as it ships. */
  const outDir = join(TMP, 'dist')
  await new Promise((ok, fail) =>
    start([VITE, 'build', '--outDir', outDir, '--emptyOutDir'], { VITE_ASSIST_ENABLED: '' }).once('exit', (c) => (c === 0 ? ok() : fail(new Error('build failed')))),
  )
  const preview = start([VITE, 'preview', '--outDir', outDir, '--port', '4173', '--strictPort'])
  await waitFor('http://127.0.0.1:4173/donnataxtool/')
  await open(PREVIEW)
  results.flagOffText = await evaluate(`document.querySelector('main').innerText.includes('Assisted mode is not available')`)
  await record('flag off (production build)')
  await stop(preview)
} finally {
  writeFileSync(OUT, JSON.stringify(results, null, 2))
  console.log(`wrote ${OUT}`)
  ws.close()
  chrome.kill()
  for (const c of children) c.kill()
}
