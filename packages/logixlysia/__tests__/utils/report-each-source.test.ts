import { expect, test } from 'bun:test'
import path from 'node:path'
import { Elysia } from 'elysia'
import { flushLogixlysia, logixlysia } from '../../src'
import type { Options } from '../../src/interfaces'
import { spyConsole } from '../_helpers/console'

const PARTS = ['first', 'second', 'third']
const REQUESTS = 3
const quiet = { showStartupMessage: false, useTransportsOnly: true }

const failWith = (part: string) => (): never => {
  throw new Error(`the ${part} is broken`)
}

/** Plugins whose parts all fail on every request, named by what fails. */
const BROKEN: Record<string, Options[]> = {
  enrichers: [
    {
      config: {
        ...quiet,
        enrichers: PARTS.map(failWith),
        transports: [{ log: () => {} }]
      }
    }
  ],
  // A file cannot be a directory, so none of these can be opened.
  'log files': PARTS.map(part => ({
    config: {
      disableInternalLogger: true,
      logFilePath: path.join(import.meta.path, `the ${part} is broken`, 'log'),
      showStartupMessage: false
    }
  })),
  'transports that reject': [
    {
      config: {
        ...quiet,
        transports: PARTS.map(part => ({
          log: () => Promise.reject(new Error(`the ${part} is broken`))
        }))
      }
    }
  ],
  'transports that throw': [
    {
      config: {
        ...quiet,
        transports: PARTS.map(part => ({ log: failWith(part) }))
      }
    }
  ],
  'transports whose flush fails': [
    {
      config: {
        ...quiet,
        transports: PARTS.map(part => ({
          flush: failWith(part),
          log: () => {}
        }))
      }
    }
  ]
}

// The first to fail took the one report every five seconds, on every request.
test.each(Object.keys(BROKEN))(
  'without onError, %s that all fail are each named on stderr once in five seconds',
  async name => {
    const console = spyConsole(['error'])
    try {
      const apps = (BROKEN[name] ?? []).map(options => ({
        app: new Elysia().use(logixlysia(options)).get('/', () => 'ok'),
        options
      }))
      const serve = async (left: number): Promise<void> => {
        for await (const { app, options } of apps) {
          await app.handle(new Request('http://localhost/'))
          await flushLogixlysia(options)
        }
        if (left > 1) {
          await serve(left - 1)
        }
      }
      await serve(REQUESTS)

      const printed = console.spies.error.mock.calls.map(([text]) =>
        String(text)
      )
      const reports = PARTS.map(
        part =>
          printed.filter(text => text.includes(`the ${part} is broken`)).length
      )
      expect(reports).toEqual([1, 1, 1])
    } finally {
      console.restore()
    }
  }
)
