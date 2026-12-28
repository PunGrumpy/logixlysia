import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { seededRandom } from '../_helpers/seeded'

const SECRET = 's3cr3tvalue'
const SEEDS = 64

/** What stands before a name when a URL was escaped twice or joined by hand. */
const BEFORE = ['', 'amp;', '?', '%3F', '%23', '%20', '+', 'amp;amp;']
const AFTER = ['', '%20', '+']
const SECRET_NAMES = ['token', 'access_token', 'apiKey', 'user[password]']
const HARMLESS_NAMES = ['page', 'tokenizer', 'q', 'maxTokens']

/** The two lines of one request: one logged by the handler with the parsed query, and the access line. */
const linesOf = async (query: string, headers?: HeadersInit) => {
  const memory = createMemoryTransport()
  const app = new Elysia()
    .use(
      logixlysia({
        config: {
          autoRedact: true,
          logQueryParams: true,
          showStartupMessage: false,
          transports: [memory],
          useTransportsOnly: true
        }
      })
    )
    .get('/cb', ({ query: parsed, request, store }) => {
      store.logger.info(request, 'called back', {
        query: parsed,
        referer: request.headers.get('referer')
      })
      return 'ok'
    })
  await app.handle(new Request(`http://localhost/cb${query}`, { headers }))
  expect(memory.records).toHaveLength(2)
  return JSON.stringify(memory.records)
}

const buildQuery = (seed: number): string => {
  const { pick, upTo } = seededRandom(seed)
  const pair = (names: readonly string[], value: string): string =>
    `${pick(BEFORE)}${pick(names)}${pick(AFTER)}=${value}`
  const pairs = [pair(HARMLESS_NAMES, 'shown1'), pair(HARMLESS_NAMES, 'shown2')]
  pairs.splice(upTo(3), 0, pair(SECRET_NAMES, SECRET))
  return `?${pairs.join('&')}`
}

describe('autoRedact and a query whose URL was joined or escaped badly', () => {
  test.each([
    ['an & escaped for HTML', '?page=1&amp;token='],
    ['a second question mark', '??token='],
    ['a space before the name', '?page=1&%20token='],
    ['a space after the name', '?page=1&token%20=']
  ])('masks a token behind %s', async (_, start) => {
    const query = `${start}${SECRET}`
    const lines = await linesOf(query, {
      referer: `https://app.example/from${query}`
    })
    expect(lines).not.toContain(SECRET)
  })

  test('masks each secret of generated queries and no other value', async () => {
    const results = await Promise.all(
      Array.from({ length: SEEDS }, async (_, seed) => {
        const query = buildQuery(seed)
        const lines = await linesOf(query)
        return {
          isSecretShown: lines.includes(SECRET),
          query,
          shown: ['shown1', 'shown2'].filter(value => lines.includes(value))
        }
      })
    )
    for (const { isSecretShown, query, shown } of results) {
      expect({ isSecretShown, query, shown }).toEqual({
        isSecretShown: false,
        query,
        shown: ['shown1', 'shown2']
      })
    }
  })

  test('keeps a count under a heading with an & or a ? in it', async () => {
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
        store.logger.info(request, 'clicks', {
          'Forgot password?': 3,
          'Privacy & cookies': 12
        })
        return 'ok'
      })
    await app.handle(new Request('http://localhost/'))
    expect(memory.records[0]?.meta?.context).toMatchObject({
      'Forgot password?': 3,
      'Privacy & cookies': 12
    })
  })
})
