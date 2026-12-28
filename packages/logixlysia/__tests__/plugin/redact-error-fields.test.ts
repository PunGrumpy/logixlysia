import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { HttpError } from '../../src/errors'
import { createMemoryTransport } from '../../src/testing'

const PAIR = 'login failed: user=app password=hunter2'
const MASKED_PAIR = 'login failed: user=app password=[REDACTED]'

/** The records of a request whose handler throws `thrown`, or logs it when `isLogged`. */
const recordsOf = async (thrown: Error, isLogged = false) => {
  const memory = createMemoryTransport()
  const app = new Elysia()
    .use(
      logixlysia({
        config: {
          autoRedact: true,
          showStartupMessage: false,
          transports: [memory],
          useTransportsOnly: true
        }
      })
    )
    .get('/', ({ request, store }) => {
      if (!isLogged) {
        throw thrown
      }
      store.logger.error(request, 'insert failed', { error: thrown })
      return 'ok'
    })
  await app.handle(new Request('http://localhost/'))
  return memory.records
}

describe('autoRedact and a JSON number under a secret name in error text', () => {
  test.each([
    ['{"holder":"Ada","cvv":735}', '{"holder":"Ada","cvv":[REDACTED]}'],
    ['{"password":73519,"code":422}', '{"password":[REDACTED],"code":422}'],
    ['{"pin": 1, "token" : -7.5e3 }', '{"pin": 1, "token" : [REDACTED] }'],
    [
      String.raw`{"body":"{\"cvv\":735,\"code\":422}"}`,
      String.raw`{"body":"{\"cvv\":[REDACTED],\"code\":422}"}`
    ],
    [
      '{"hasPassword":true,"token":null,"tokens":12}',
      '{"hasPassword":true,"token":null,"tokens":12}'
    ]
  ])('writes %s as %s', async (body, masked) => {
    const [record] = await recordsOf(new Error(`billing said 422 to ${body}`))
    expect(record?.meta?.error).toMatchObject({
      message: `billing said 422 to ${masked}`
    })
  })
})

describe('autoRedact and a pair in the fields that explain an error', () => {
  test('masks it in the why of a thrown HttpError and keeps the advice of its fix', async () => {
    const fix = 'Start the server with DB_PASSWORD=<your password>'
    const [record] = await recordsOf(
      new HttpError(500, 'Cannot save', { fix, why: PAIR })
    )
    expect(record?.meta?.error).toMatchObject({ fix, why: MASKED_PAIR })
  })

  test.each(['detail', 'internal', 'why'])(
    'masks it in the %s of a logged error',
    async key => {
      const [record] = await recordsOf(
        Object.assign(new Error('duplicate key'), { [key]: PAIR }),
        true
      )
      expect(JSON.stringify(record)).toContain('duplicate key')
      expect(JSON.stringify(record)).not.toContain('hunter2')
    }
  )
})
