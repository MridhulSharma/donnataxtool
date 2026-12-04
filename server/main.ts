/** Runnable offline synthetic agent. Intentionally has no live-provider option. */
import { createDemoApplication } from './bootstrap'
import { createOfflineDemoTransport, offlineDemoConfig } from './demo/offline-transport'

async function main() {
  if (process.argv.slice(2).join(' ') !== '--synthetic-demo') throw new Error('Explicit demo mode required')
  const app = createDemoApplication({ mode: 'synthetic-demo', config: offlineDemoConfig(), transport: createOfflineDemoTransport() })
  const server = await app.start()
  console.log('Offline synthetic agent listening at http://127.0.0.1:5174/api/agent (no external provider calls).')
  const close = () => { server.close(); server.closeIdleConnections() }
  process.once('SIGINT', close); process.once('SIGTERM', close)
  server.once('close', () => { process.off('SIGINT', close); process.off('SIGTERM', close) })
}
main().catch(() => { console.error('Synthetic demo startup failed. Check local mode and port availability.'); process.exitCode = 1 })
