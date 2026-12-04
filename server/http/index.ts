/** A-06 HTTP transport for POST /api/agent. See docs/AGENT_PROVIDER.md. */
export { AGENT_PATH, createAgentHttpHandler, encodeEventLine, statusFor, type AgentHttpOptions } from './handler'
export { DEV_HOST, DEV_PORT, startAgentServer, type AgentServerOptions } from './server'
