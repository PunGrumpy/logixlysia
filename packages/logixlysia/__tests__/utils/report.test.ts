import { describe, expect, test } from 'bun:test'
import path from 'node:path'
import { createErrorReporter } from '../../src/utils/report'
import { CHILD_PROCESS_TIMEOUT_MS } from '../_helpers/child-process'
import { spyConsole } from '../_helpers/console'
import { runScript } from '../_helpers/run-script'

const packageRoot = path.join(import.meta.dir, '..', '..')

// Bun prints an error object with the source lines it was thrown on. In the
// minified build that excerpt is a kilobyte of code before the message.
const SOURCE_EXCERPT = /^\s*\d+ \| /mu

describe('a failure report without onError', () => {
  test.concurrent(
    'a failed transport prints its message and stack, not its source',
    async () => {
      const script = `
      import { createHttpTransport } from './src/adapters/shared'
      const server = Bun.serve({ port: 0, fetch: () => new Response('') })
      const port = server.port
      server.stop(true)
      const transport = createHttpTransport({
        body: entries => JSON.stringify(entries),
        headers: {},
        name: 'Axiom',
        options: { flushIntervalMs: 10, retries: 0 },
        url: 'http://127.0.0.1:' + port + '/ingest'
      })
      transport.log('INFO', 'hello', {})
      await Bun.sleep(500)
    `
      const proc = await runScript(script, { cwd: packageRoot })

      // Bun 1.3 names the code `ConnectionRefused`.
      expect(proc.stderr).toMatch(
        /^\[logixlysia\] Axiom transport failed: Error: \[logixlysia\] Axiom transport: request failed \((?:ECONNREFUSED|ConnectionRefused)\)$/mu
      )
      expect(proc.stderr).toMatch(/^\s+at /mu)
      expect(proc.stderr).not.toMatch(SOURCE_EXCERPT)
      expect(proc.exitCode).toBe(0)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test.concurrent(
    "a failure keeps the error's own properties and its cause",
    async () => {
      const script = `
      import { createErrorReporter } from './src/utils/report'
      const report = createErrorReporter('transport', 'transport failed')
      report(
        Object.assign(
          new TypeError('Unable to connect', { cause: new Error('socket closed') }),
          { code: 'ECONNREFUSED' }
        )
      )
    `
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.stderr).toContain(
        '[logixlysia] transport failed: TypeError: Unable to connect'
      )
      expect(proc.stderr).toContain("code: 'ECONNREFUSED'")
      expect(proc.stderr).toContain('[cause]: Error: socket closed')
      expect(proc.stderr).not.toMatch(SOURCE_EXCERPT)
      expect(proc.exitCode).toBe(0)
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  // Bun 1.3 dies when it has to write a symbol into the stack of an error.
  test.concurrent(
    'an error whose name is a symbol is reported wherever inspect would find it',
    async () => {
      const script = `
      import { createErrorReporter } from './src/utils/report'
      const named = () => Object.assign(new Error('declined'), { name: Symbol('card') })
      const failures = [
        named(),
        new Error('outer', { cause: new Error('middle', { cause: named() }) }),
        new AggregateError([new Error('first'), named()], 'outer')
      ]
      for (const failure of failures) {
        createErrorReporter('transport', 'transport failed')(failure)
      }
    `
      const proc = await runScript(script, { cwd: packageRoot })

      expect(proc.exitCode).toBe(0)
      expect(proc.stderr.match(/transport failed: .*declined/gu)).toHaveLength(
        3
      )
    },
    CHILD_PROCESS_TIMEOUT_MS
  )

  test('a value that cannot be inspected is still reported', () => {
    const console = spyConsole(['error'])
    try {
      const report = createErrorReporter('transport', 'transport failed')
      const error = new Error('hidden')
      Object.defineProperty(error, 'stack', {
        get() {
          throw new Error('stack getter failed')
        }
      })

      expect(() => report(error)).not.toThrow()
      expect(console.spies.error).toHaveBeenCalledTimes(1)
      const [line] = console.spies.error.mock.calls[0] ?? []
      expect(line).toStartWith('[logixlysia] transport failed: ')
    } finally {
      console.restore()
    }
  })
})
