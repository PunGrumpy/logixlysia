import { inspect } from 'node:util'
import type { SinkErrorContext } from '../interfaces'

const REPORT_INTERVAL_MS = 5000

/**
 * The text a failure prints on stderr. Bun prints an error object with the
 * source lines it was thrown on, and in the minified build those come before
 * the message. `inspect` keeps the message, the stack, the cause and the own
 * properties without them.
 */
export const describeFailure = (error: unknown): string => {
  try {
    return inspect(error)
  } catch {
    // A reporter must not throw, and a hostile getter makes inspect throw.
    return '<a value that cannot be inspected>'
  }
}

export type ErrorReporter = (
  error: unknown,
  onError?: (context: SinkErrorContext) => void
) => void

export const createErrorReporter = (
  sink: SinkErrorContext['sink'],
  label: string
): ErrorReporter => {
  let lastReportedAt = 0

  return (error, onError) => {
    if (onError) {
      try {
        onError({ error, sink })
      } catch {
        // Swallow errors thrown by the hook itself.
      }
      return
    }

    const now = Date.now()
    if (now - lastReportedAt < REPORT_INTERVAL_MS) {
      return
    }
    lastReportedAt = now
    console.error(`[logixlysia] ${label}: ${describeFailure(error)}`)
  }
}
