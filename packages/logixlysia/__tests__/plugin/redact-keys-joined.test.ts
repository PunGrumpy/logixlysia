import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { seededRandom } from '../_helpers/seeded'

const MASKED = '[REDACTED]'
const SECRET = 'AB123456C'

const JOINS: readonly ((name: string) => string)[] = [
  name => `user[${name}]`,
  name => `user.${name}`,
  name => `user:${name}`,
  name => `users[0][${name}]`,
  name => `${name}[0]`,
  name => `${name}[]`,
  name => `$${name}`,
  name => `@${name}`,
  name => `where.$${name}`
]
const SPELLINGS = ['nationalId', 'national_id', 'NATIONAL-ID', 'NationalId']
const JOINED_KEYS = JOINS.flatMap(join => SPELLINGS.map(join))

/** The context and the request URL of a line whose context is `context`. */
const logged = async (
  redactKeys: string[],
  context: Record<string, unknown>,
  query = ''
) => {
  const memory = createMemoryTransport()
  const app = new Elysia()
    .use(
      logixlysia({
        config: {
          autoRedact: true,
          logQueryParams: true,
          redactKeys,
          showStartupMessage: false,
          transports: [memory],
          useTransportsOnly: true
        }
      })
    )
    .get('/', ({ request, store }) => {
      store.logger.info(request, 'user', context)
      return 'ok'
    })
  await app.handle(new Request(`http://localhost/${query}`))
  const [line] = memory.records
  const request = line?.meta?.request as { url: string } | undefined
  return { context: line?.meta?.context, url: request?.url }
}

describe('a name in redactKeys and a joined key', () => {
  test('masks the name where a built-in name is masked', async () => {
    const results = await Promise.all(
      JOINED_KEYS.map(async (key, seed) => {
        const { pick } = seededRandom(seed)
        const { context, url } = await logged(
          [pick(SPELLINGS)],
          { [key]: SECRET, [`${key}.length`]: 9 },
          `?${encodeURIComponent(key)}=${SECRET}&page=2`
        )
        return { context, key, url }
      })
    )
    for (const { context, key, url } of results) {
      expect(context).toEqual({ [key]: MASKED, [`${key}.length`]: 9 })
      expect(url).not.toContain(SECRET)
      expect(url).toEndWith('&page=2')
    }
  })

  test('masks the name in the pairs of an error message', async () => {
    const { context } = await logged(['nationalId'], {
      error: new Error(`rejected user[nationalId]=${SECRET}`)
    })
    expect(JSON.stringify(context)).not.toContain(SECRET)
  })

  test('compares an entry that holds a dot with the whole key', async () => {
    const context = {
      'account.user.email': 'a',
      email: 'b',
      user: { email: 'c' },
      'user.email': 'd'
    }
    const line = await logged(['user.email'], context)
    expect(line.context).toEqual({ ...context, 'user.email': MASKED })
  })
})
