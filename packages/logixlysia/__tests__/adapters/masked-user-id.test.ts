import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { everyAdapter } from './every-adapter'
import { stubFetch } from './helpers'

/** Where a vendor looks for the user, as the request body spells it. */
const USER_FIELD: [string, RegExp][] = [
  ['datadog', /"usr":\{/u],
  // PostHog marks an event of nobody instead.
  ['posthog', /^(?!.*\$process_person_profile)/su],
  ['posthogLogs', /"key":"posthogDistinctId"/u],
  ['sentry', /"user\.id":/u]
]

/** What one adapter sends for a request by the user `id`, with `autoRedact` on. */
const bodyFor = async (adapter: string, id: unknown): Promise<string> => {
  const stub = stubFetch()
  const transport = everyAdapter()[adapter]
  try {
    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            autoRedact: true,
            transports: transport && [transport],
            useTransportsOnly: true
          }
        })
      )
      .get('/', ({ log }) => {
        log.mergeContext({ userId: id })
        return 'ok'
      })
    await app.handle(new Request('http://localhost/'))
    await transport?.flush()
    return stub.calls[0]?.body ?? ''
  } finally {
    stub.restore()
  }
}

const PROFILE = 'https://id.example/u?email=alice@example.com'

test.each(USER_FIELD)(
  '%s gets no user id when it was masked, as text or in a URL object',
  async (adapter, field) => {
    expect(await bodyFor(adapter, 'user-1')).toMatch(field)
    expect(await bodyFor(adapter, PROFILE)).not.toMatch(field)
    expect(await bodyFor(adapter, new URL(PROFILE))).not.toMatch(field)
  }
)
