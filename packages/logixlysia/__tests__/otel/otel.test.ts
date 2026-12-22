import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'bun'
import { CHILD_PROCESS_TIMEOUT_MS } from '../_helpers/child-process'

// The "not installed" branch needs @opentelemetry/api to be unresolvable, but
// mock.module registrations from otel-mock.test.ts persist for the whole test
// process and are evaluated eagerly, so they can neither be unregistered nor
// made to throw. Run the assertion in a fresh subprocess with no mocks.
// The package is a devDependency, so the script hides it from `require`
// before it loads `src`.
const script = `
import Module from 'node:module'

const resolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === '@opentelemetry/api') {
    throw Object.assign(new Error('Cannot find module ' + request), { code: 'MODULE_NOT_FOUND' })
  }
  return resolve.call(this, request, ...rest)
}

const { getOtelApi } = await import('./src/helpers/otel-api')
const { createLogger } = await import('./src/logger')
const { injectTraceContext } = await import('./src/otel')

if (getOtelApi() !== null) {
  throw new Error('expected @opentelemetry/api to be unresolvable')
}

const logger = createLogger({
  config: { disableInternalLogger: true, disableFileLogging: true }
})
const request = new Request('http://localhost/')

if (injectTraceContext(logger, request) !== undefined) {
  throw new Error('expected injectTraceContext to return undefined')
}
if (Object.keys(logger.getContext(request)).length > 0) {
  throw new Error('expected request context to stay empty')
}
`

describe('logixlysia/otel', () => {
  test(
    'injectTraceContext is a no-op when OpenTelemetry is not installed',
    () => {
      const result = spawnSync({
        cmd: [process.execPath, '-e', script],
        cwd: `${import.meta.dir}/../..`,
        stderr: 'pipe'
      })

      if (result.exitCode !== 0) {
        throw new Error(`Subprocess failed:\n${result.stderr.toString()}`)
      }
      expect(result.exitCode).toBe(0)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )
})
