/** Local synthetic runtime: offline by default, live only with an explicit flag/provider. */
import { createDemoApplication } from './bootstrap'
import { createOfflineDemoTransport, offlineDemoConfig } from './demo/offline-transport'
import { createLiveDemoApplication, openRouterDemoEnvironment } from './live'

async function main() {
  const flag = process.argv.slice(2).join(' ')
  if (flag !== '--synthetic-demo' && flag !== '--live-synthetic-demo' && flag !== '--openrouter-synthetic-demo') throw new Error('Explicit demo mode required')
  const live = flag !== '--synthetic-demo'
  const liveApp = live ? await createLiveDemoApplication(flag === '--openrouter-synthetic-demo' ? openRouterDemoEnvironment(process.env) : process.env) : null
  const app = liveApp ? liveApp.app
    : createDemoApplication({ mode: 'synthetic-demo', config: offlineDemoConfig(), transport: createOfflineDemoTransport() })
  const port = process.env.DONNA_AGENT_PORT === undefined ? 5174 : Number(process.env.DONNA_AGENT_PORT)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid local port')
  const server = await app.start(port)
  if (liveApp) console.log(`Provider ${liveApp.config.provider}; generation ${liveApp.config.generationModel}; critic ${liveApp.config.criticModel}; session cap $${liveApp.config.sessionMaxUsdMicros / 1000000}.`)
  console.log(`${live ? 'Live-model' : 'Offline'} synthetic agent listening at http://127.0.0.1:${port}/api/agent. Public deployment is disabled.`)
  const close = () => { server.close(); server.closeIdleConnections() }
  process.once('SIGINT', close); process.once('SIGTERM', close)
  server.once('close', () => { process.off('SIGINT', close); process.off('SIGTERM', close) })
}
main().catch(() => { console.error('Synthetic demo startup failed. Check explicit provider, configuration, credential, pricing and local port.'); process.exitCode = 1 })
