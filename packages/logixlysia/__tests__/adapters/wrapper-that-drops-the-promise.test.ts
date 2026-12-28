import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { flushLogixlysia, logixlysia } from '../../src'
import type { Transport } from '../../src/interfaces'
import { createPostHogTransport } from '../../src/posthog'
import { waitFor } from '../_helpers/wait-for'
import { stubFetch } from './helpers'
import type { StubResponse } from './helpers'

/** Transports of a user's own around an adapter. The types allow each. */
const WRAPPERS: Record<string, (adapter: Transport) => Transport> = {
  'drops what log() returned': adapter => ({
    ...adapter,
    log: (...line) => {
      adapter.log(...line)
    }
  }),
  'drops it in an async log()': adapter => ({
    ...adapter,
    log: async (...line) => {
      await Promise.resolve()
      adapter.log(...line)
    }
  }),
  'returns it': adapter => ({
    ...adapter,
    log: (...line) => adapter.log(...line)
  }),
  'returns it from an async log()': adapter => ({
    ...adapter,
    log: async (...line) => {
      await adapter.log(...line)
    }
  })
}

const FAILURES: Record<string, StubResponse> = {
  'a refused batch': { status: 400 },
  'a vendor that is down': { status: 500 }
}

const cases = Object.keys(WRAPPERS).flatMap(wrapper =>
  Object.keys(FAILURES).map(failure => [wrapper, failure] as const)
)

// On Node a rejection that nobody handles ends the process. Bun's test runner
// fails the test that left one.
test.each(cases)(
  'behind a wrapper that %s, %s is counted and leaves no unhandled rejection',
  async (wrapper, failure) => {
    const { restore } = stubFetch([FAILURES[failure]])
    const lost: string[] = []
    const reported: string[] = []
    const adapter = createPostHogTransport({
      apiKey: 'phc_test',
      maxBatchSize: 3,
      onDropped: ({ count, reason }) => lost.push(`${count} ${reason}`),
      retries: 0
    })
    const options = {
      config: {
        onError: ({ sink }: { sink: string }) => reported.push(sink),
        showStartupMessage: false,
        transports: [WRAPPERS[wrapper](adapter)],
        useTransportsOnly: true
      }
    }
    const app = new Elysia().use(logixlysia(options)).get('/', () => 'ok')
    try {
      for await (const _ of Array.from({ length: 3 })) {
        await app.handle(new Request('http://localhost/'))
      }
      await waitFor(() => lost.length > 0)
      await flushLogixlysia(options)

      expect(lost).toEqual(['3 send-failed'])
      if (wrapper.startsWith('returns')) {
        expect(reported).toEqual(['transport'])
      }
    } finally {
      restore()
    }
  }
)
