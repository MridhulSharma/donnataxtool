/**
 * In-process replay for tests and demos. No fetch, and no timers unless the
 * tick function supplied uses them.
 *
 * Each scripted item is serialised and fed to the EventGate as a line, so a
 * recording goes through exactly the parsing and ordering rules the network
 * does. A string item is fed verbatim, which is how a test sends a malformed
 * or oversized line.
 */
import type { AgentEvent } from '../../shared/contracts'
import { EventGate, type AgentTransport, type TransportSession } from './transport'

/** Schedules one step. Tests queue steps and run them by hand; a demo might use setTimeout. */
export type Tick = (step: () => void) => void

export type ScriptItem = AgentEvent | string

export interface RecordedOptions {
  /** Played after the homeowner answers a question. */
  afterAnswer?: readonly ScriptItem[]
}

export function recordedTransport(
  script: readonly ScriptItem[],
  tick: Tick,
  options: RecordedOptions = {},
): AgentTransport {
  return {
    start(_request, handlers): TransportSession {
      const gate = new EventGate(handlers, { inactivityMs: null })

      const play = (items: readonly ScriptItem[], index = 0): void => {
        if (!gate.isOpen) return
        if (index >= items.length) return gate.replyEnded()
        tick(() => {
          if (!gate.isOpen) return
          const item = items[index]
          gate.line(typeof item === 'string' ? item : JSON.stringify(item))
          play(items, index + 1)
        })
      }
      play(script)

      return {
        answer() {
          if (!gate.awaitingAnswer) return
          play(options.afterAnswer ?? [])
        },
        cancel: () => gate.cancel(),
        closed: gate.closed,
      }
    },
  }
}
