import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia, useLogger } from '../../src'
import type { LogixlysiaStore } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { spyConsole } from '../_helpers/console'

/** What one request to `handler` wrote, to the console and to a transport. */
const written = async (
  handler: (context: { request: Request; store: LogixlysiaStore }) => unknown
): Promise<string[]> => {
  const transport = createMemoryTransport()
  const { restore, spies } = spyConsole(['error', 'info', 'warn'])
  try {
    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            disableFileLogging: true,
            transports: [transport]
          },
          preset: 'prod'
        })
      )
      .get('/boom', handler)
    await app.handle(new Request('http://localhost/boom'))
    const printed = Object.values(spies)
      .flatMap(spy => spy.mock.calls.map(call => String(call[0])))
      .join('\n')
    return [printed, JSON.stringify(transport.records)]
  } finally {
    restore()
  }
}

const failures: [name: string, thrown: unknown][] = [
  [
    'an upstream body',
    new Error('upstream 400 body: {"client_secret":"opaque-1"}')
  ],
  [
    'a DSN in a cause',
    new Error('connect failed', {
      cause: new Error('invalid dsn host=db user=app password=opaque-1')
    })
  ],
  [
    'the errors an AggregateError holds',
    new AggregateError(
      [
        new Error('replica a: password=opaque-1'),
        'replica b: token=opaque-1',
        new AggregateError([new Error('replica c: secret=opaque-1')], 'c')
      ],
      'no replica took password=opaque-1'
    )
  ],
  ['a thrown string', 'invalid dsn host=db password=opaque-1']
]

test.each(failures)(
  'a failed request never logs the secret in %s',
  async (_name, thrown) => {
    const outputs = await written(() => {
      throw thrown
    })
    for (const output of outputs) {
      expect(output).toContain('[REDACTED]')
      expect(output).not.toContain('opaque-1')
    }
  }
)

const TEXT = 'connect failed: password=opaque-1'
const contexts: [name: string, context: Record<string, unknown>][] = [
  ['an Error in context.error', { error: new Error(TEXT) }],
  ['an Error in context.err', { err: new Error(TEXT) }],
  ['a string in context.error', { error: TEXT }]
]

test.each(contexts)(
  'a line logged with %s never shows its secret',
  async (_name, context) => {
    const outputs = await written(({ request, store }) => {
      store.logger.error(request, TEXT, context)
      useLogger().error(TEXT, context)
      return 'ok'
    })
    for (const output of outputs) {
      expect(output).toContain('connect failed: password=[REDACTED]')
      expect(output).not.toContain('opaque-1')
    }
  }
)
