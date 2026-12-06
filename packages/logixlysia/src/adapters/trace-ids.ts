import { getPath } from './shared'

const TRACE_ID = /^[\da-f]{32}$/u
const SPAN_ID = /^[\da-f]{16}$/u
const ZERO_TRACE_ID = '0'.repeat(32)
const ZERO_SPAN_ID = '0'.repeat(16)

const hexId = (
  value: unknown,
  pattern: RegExp,
  zero: string
): string | undefined => {
  if (typeof value !== 'string') {
    return
  }
  const id = value.toLowerCase()
  return pattern.test(id) && id !== zero ? id : undefined
}

export interface TraceIds {
  spanId?: string
  traceId?: string
}

/** Reads `context.trace_id` and `context.span_id`, each kept only when it is a valid W3C id. */
export const traceIds = (meta: Record<string, unknown>): TraceIds => {
  const traceId = hexId(
    getPath(meta, 'context.trace_id'),
    TRACE_ID,
    ZERO_TRACE_ID
  )
  const spanId = hexId(getPath(meta, 'context.span_id'), SPAN_ID, ZERO_SPAN_ID)
  return {
    ...(traceId && { traceId }),
    ...(spanId && { spanId })
  }
}
