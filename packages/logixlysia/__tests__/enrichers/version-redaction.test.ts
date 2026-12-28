import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { userAgentEnricher } from '../../src/enrichers'
import type { Options } from '../../src/interfaces'
import { createMemoryTransport } from '../../src/testing'
import { redact } from '../../src/utils/redact'
import { seededRandom } from '../_helpers/seeded'

const MASKED = '[REDACTED]'
const SEEDS = 64

const AGENTS: readonly ((version: string) => string)[] = [
  version =>
    `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36`,
  version =>
    `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Mobile Safari/537.36`,
  version =>
    `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36 Edg/${version}`,
  version =>
    `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Safari/537.36 OPR/${version}`
]

/** What the line of one request holds, with `extra` added to its context. */
const loggedContext = async (
  agent: string,
  extra: Record<string, unknown>,
  config: NonNullable<Options['config']> = {}
): Promise<Record<string, unknown>> => {
  const memory = createMemoryTransport()
  const app = new Elysia()
    .use(
      logixlysia({
        config: {
          autoRedact: true,
          enrichers: [userAgentEnricher(), () => extra],
          showStartupMessage: false,
          transports: [memory],
          useTransportsOnly: true,
          ...config
        }
      })
    )
    .get('/', () => 'ok')
  await app.handle(
    new Request('http://localhost/', { headers: { 'user-agent': agent } })
  )
  return memory.records[0]?.meta?.context as Record<string, unknown>
}

describe('autoRedact and a version that reads as an IPv4 address', () => {
  test('keeps the browser version of Chrome, Edge and Opera, and masks an address under any other name', async () => {
    const contexts = await Promise.all(
      Array.from({ length: SEEDS }, async (_, seed) => {
        const { pick, upTo } = seededRandom(seed)
        const version = pick([
          `${1 + upTo(255)}.0.0.0`,
          [1 + upTo(255), upTo(256), upTo(256), upTo(256)].join('.')
        ])
        const context = await loggedContext(pick(AGENTS)(version), {
          conversion: version,
          hops: [version],
          note: `version ${version}`,
          peer: version,
          versions: { server: version }
        })
        return { context, seed, version }
      })
    )
    for (const { context, seed, version } of contexts) {
      expect({ context, seed }).toMatchObject({
        context: {
          conversion: MASKED,
          hops: [MASKED],
          note: `version ${MASKED}`,
          peer: MASKED,
          ua: { browserVersion: version },
          versions: { server: MASKED }
        },
        seed
      })
    }
  })

  test.each([
    'version',
    'appVersion',
    'app_version',
    'fileVersion',
    'service.version',
    'X-App-Version'
  ])('keeps %s', async key => {
    const context = await loggedContext('curl/8.5.0', { [key]: '6.1.0.22' })
    expect(context[key]).toBe('6.1.0.22')
  })

  test('keeps the version in a header', () => {
    const headers = redact(
      new Headers({ 'x-app-version': '6.1.0.22', 'x-peer': '6.1.0.22' })
    )
    expect(Object.fromEntries(headers)).toEqual({
      'x-app-version': '6.1.0.22',
      'x-peer': MASKED
    })
  })

  test('masks any other secret under such a name', async () => {
    const context = await loggedContext('curl/8.5.0', {
      apiVersion: 'dev@example.com',
      appVersion: '6.1.0.22 from 10.0.0.1'
    })
    expect(context).toMatchObject({
      apiVersion: MASKED,
      appVersion: `${MASKED} from ${MASKED}`
    })
  })

  test('masks the version when redactKeys or redactPatterns asks for it', async () => {
    const agent = 'Mozilla/5.0 Chrome/120.0.0.0 Safari/537.36'
    const [byKey, byPattern] = await Promise.all([
      loggedContext(agent, {}, { redactKeys: ['browserVersion'] }),
      loggedContext(agent, {}, { redactPatterns: [/^120\.[\d.]+$/u] })
    ])
    expect(byKey).toMatchObject({ ua: { browserVersion: MASKED } })
    expect(byPattern).toMatchObject({ ua: { browserVersion: MASKED } })
  })
})
