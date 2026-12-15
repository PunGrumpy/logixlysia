import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { spyConsole } from '../_helpers/console'

const MARKER = 'hunter2secret'

test('a body that fails to parse stays out of the error line', async () => {
  const metas: unknown[] = []
  const { spies, restore } = spyConsole()
  let response: Response | undefined
  try {
    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            disableFileLogging: true,
            transports: [
              {
                log: (_level, _message, meta) => {
                  metas.push(meta)
                }
              }
            ]
          },
          preset: 'prod'
        })
      )
      .post('/login', ({ body }) => body)

    response = await app.handle(
      new Request('http://localhost/login', {
        body: `{"user":"bob","password":${MARKER}}`,
        headers: { 'content-type': 'application/json' },
        method: 'POST'
      })
    )
  } finally {
    restore()
  }

  expect(response?.status).toBe(400)
  const error = (metas as { error?: Record<string, unknown> }[]).find(
    meta => meta?.error
  )?.error
  expect(error).toBeDefined()
  expect(JSON.stringify(metas)).not.toContain(MARKER)

  const lines = Object.values(spies).flatMap(spy =>
    spy.mock.calls.map(call => String(call[0]))
  )
  expect(lines.length).toBeGreaterThan(0)
  expect(lines.join('\n')).not.toContain(MARKER)
})
