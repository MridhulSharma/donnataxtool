/**
 * The local agent server. Defaults to 127.0.0.1:5174, where the Vite dev
 * proxy sends /api (and where the frontend's mock also listens: run one or
 * the other). A production deployment serves it same-origin behind its own
 * reverse proxy; it never binds a public interface unless told to.
 */
import { createServer, type Server } from 'node:http'
import type { InvestigationHandler } from '../agent/interfaces'
import { createAgentHttpHandler } from './handler'

export const DEV_HOST = '127.0.0.1'
export const DEV_PORT = 5174

export interface AgentServerOptions {
  handler: InvestigationHandler
  host?: string
  port?: number
}

/** Start listening. Resolves with the server once it is bound. */
export function startAgentServer(options: AgentServerOptions): Promise<Server> {
  const server = createServer(createAgentHttpHandler({ handler: options.handler }))
  // The whole request body must arrive promptly; a stream's response is not limited by this.
  server.requestTimeout = 30_000
  server.headersTimeout = 10_000
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? DEV_PORT, options.host ?? DEV_HOST, () => {
      server.off('error', reject)
      resolve(server)
    })
  })
}
