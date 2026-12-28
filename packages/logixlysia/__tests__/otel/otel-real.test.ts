import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'bun'
import { CHILD_PROCESS_TIMEOUT_MS } from '../_helpers/child-process'

interface Line {
  context?: Record<string, unknown>
  message: string
}
interface ExportedSpan {
  kind: number
  spanId: string
  traceId: string
}

const runApp = (file: string, ...args: string[]): unknown => {
  const result = spawnSync({
    cmd: [process.execPath, `${import.meta.dir}/${file}`, ...args],
    cwd: `${import.meta.dir}/../..`,
    stderr: 'pipe'
  })
  if (result.exitCode !== 0) {
    throw new Error(`Subprocess failed:\n${result.stderr.toString()}`)
  }
  return JSON.parse(result.stdout.toString())
}

const run = (order: string): { lines: Line[]; spans: ExportedSpan[] } =>
  runApp('real-otel-app.ts', order) as { lines: Line[]; spans: ExportedSpan[] }

describe('logixlysia/otel with the real OpenTelemetry API', () => {
  for (const order of ['tracing-first', 'logging-first']) {
    test(
      `${order}: every line carries the request's trace`,
      () => {
        const { lines, spans } = run(order)
        const server = spans.find(span => span.kind === 1)
        expect(server).toBeDefined()
        expect(lines.map(line => line.message)).toEqual(['in handler', ''])
        for (const line of lines) {
          expect(line.context?.trace_id).toBe(server?.traceId)
          expect(spans.map(span => span.spanId)).toContain(
            line.context?.span_id as string
          )
          expect(line.context?.trace_sampled).toBe(true)
        }
      },
      CHILD_PROCESS_TIMEOUT_MS
    )
  }
  test(
    'a span with no valid ids leaves the trace of the caller on the line',
    () => {
      const traceId = '4bf92f3577b34da6a3ce929d0e0e4736'
      const parentId = '00f067aa0ba902b7'
      expect(
        runApp('invalid-span-app.ts', `00-${traceId}-${parentId}-01`)
      ).toEqual({
        context: {
          parent_span_id: parentId,
          trace_flags: '01',
          trace_id: traceId,
          trace_sampled: true
        },
        injected: null
      })
    },
    CHILD_PROCESS_TIMEOUT_MS
  )
})
