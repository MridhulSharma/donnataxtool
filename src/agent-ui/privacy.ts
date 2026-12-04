/**
 * What leaves the browser, in the words the About page shows and the README
 * repeats. A test asserts every sentence appears verbatim in README.md, so the
 * two cannot drift.
 *
 * Each sentence is one the build enforces:
 *   - manual mode: src/lib/ckan.ts is its only network client
 *   - consent and clearing: useInvestigation.ts, tested in consent.test.tsx
 *   - the synthetic boundary: server/provider/privacy.ts
 *   - no free text to the model: server/investigation (no role:user messages)
 *   - nothing internal on the wire: shared/contracts/events.ts, strict objects
 *   - offline runtime: server/demo/offline-transport.ts
 *
 * Deliberately absent: how long the server keeps anything, and what a session
 * costs. Nothing in the interface substantiates either.
 */
export const PRIVACY_FACTS: readonly string[] = [
  "Manual mode runs entirely in your browser and sends nothing to Donna. Its only requests are lookups to the City of Boston's public data portal.",
  'Assisted mode sends nothing until you agree to it, each visit. Your agreement is kept only on the open page and is never saved.',
  "Once you agree, assisted mode sends Donna's assisted-mode server the parcel ID, the fiscal year and the answers you choose to its questions.",
  'Assisted mode is a demonstration on made-up sample records only, and the server enforces it: it refuses to call the AI model service for any case or evidence that refers to records that are not sample records, and for a case with no records named at all.',
  'Assisted mode has no free-text box. The server never passes a message typed by a homeowner to the AI model.',
  "Nothing the server sends back can carry the AI model's reasoning, a prompt, a response from the model service, a stack trace or an API key. Every message has a fixed shape, and a field for any of these cannot be added.",
  'The offline demonstration runtime makes no calls to an external AI model service.',
  "Clearing the session cancels a check that is still running and forgets the check, its transcript and your agreement. Assisted mode writes nothing to your browser's storage.",
]
