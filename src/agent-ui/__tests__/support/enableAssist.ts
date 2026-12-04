/**
 * Turns the assisted-mode flag on for a test file. Import it FIRST, before
 * anything that imports AssistPage: the page reads VITE_ASSIST_ENABLED once,
 * when its module is evaluated, so that a build with the flag off never
 * contains the lazy import of the body at all.
 */
import { vi } from 'vitest'

vi.stubEnv('VITE_ASSIST_ENABLED', 'true')
