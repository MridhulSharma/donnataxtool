/**
 * The one place that talks to the Anthropic Messages API.
 *
 * Everything above it sees `MessagesTransport`, so tests inject a scripted
 * transport and need no API key or network. The production transport makes
 * exactly one HTTP request per call: the SDK's automatic retries are off, and
 * there is no fallback model.
 *
 * What it returns is treated as untrusted and normalized by the caller. Errors
 * it throws are classified by the caller into sanitized codes; their messages
 * are never logged or passed on.
 */
import Anthropic from '@anthropic-ai/sdk'

export type MessageParams = Anthropic.MessageCreateParamsNonStreaming

export interface MessagesTransport {
  create(params: MessageParams, options: { signal: AbortSignal; timeoutMs: number }): Promise<unknown>
}

export interface AnthropicTransportOptions {
  apiKey: string
  /** Test seam: a fetch implementation. Production leaves it unset. */
  fetch?: typeof fetch
  /** Test seam: the API base URL. Production leaves it unset. */
  baseURL?: string
}

export function anthropicTransport(options: AnthropicTransportOptions): MessagesTransport {
  const client = new Anthropic({
    apiKey: options.apiKey,
    maxRetries: 0,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.baseURL ? { baseURL: options.baseURL } : {}),
  })
  return Object.freeze({
    create: (params: MessageParams, { signal, timeoutMs }: { signal: AbortSignal; timeoutMs: number }) =>
      client.messages.create(params, { signal, timeout: timeoutMs, maxRetries: 0 }) as Promise<unknown>,
  })
}

/** Did the SDK give up waiting (its own timeout)? */
export function isTransportTimeout(error: unknown): boolean {
  return error instanceof Anthropic.APIConnectionTimeoutError
}
