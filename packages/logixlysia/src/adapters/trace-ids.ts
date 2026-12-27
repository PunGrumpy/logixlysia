import { getPath } from './shared'

// An id of zeros only is invalid.
const TRACE_ID = /^(?!0{32})[\da-f]{32}$/u
const SPAN_ID = /^(?!0{16})[\da-f]{16}$/u

const hexId = (value: unknown, valid: RegExp): string | undefined => {
  const id = typeof value === 'string' ? value.toLowerCase() : ''
  return valid.test(id) ? id : undefined
}

/** Reads `context.trace_id` and `context.span_id`, each kept only when it is a valid W3C id. */
export const traceIds = (
  meta: Record<string, unknown>
): { spanId?: string; traceId?: string } => ({
  spanId: hexId(getPath(meta, 'context.span_id'), SPAN_ID),
  traceId: hexId(getPath(meta, 'context.trace_id'), TRACE_ID)
})
