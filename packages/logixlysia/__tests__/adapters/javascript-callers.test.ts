import { describe, expect, test } from 'bun:test'
import { createHttpTransport } from '../../src/adapters/shared'
import type { HttpTransportInput, LogEntry } from '../../src/adapters/shared'
import { createOtlpTransport } from '../../src/otlp'
import { createSentryTransport } from '../../src/sentry'
import { sleep } from '../_helpers/sleep'
import { everyAdapter } from './every-adapter'
import { stubFetch } from './helpers'
import type { StubResponse } from './helpers'

/** What a `body` or `rejected` of the user's own can do that the types allow or a cast hides. */

const drain = (entries: LogEntry[]): string => {
  let text = ''
  for (let entry = entries.shift(); entry; entry = entries.shift()) {
    text += `${entry.message}\n`
  }
  return text
}

const LINES = ['one', 'two', 'three', 'four']

/** Logs four entries through `input`, and returns what came of them. */
const send = async (
  responses: StubResponse[],
  input: Partial<HttpTransportInput>
) => {
  const stub = stubFetch(responses)
  const dropped: string[] = []
  try {
    const transport = createHttpTransport({
      body: drain,
      headers: {},
      name: 'Test',
      options: {
        onDropped: ({ count, reason }) => dropped.push(`${count} ${reason}`),
        onError: () => {},
        retries: 0
      },
      url: 'https://ingest.example/v1',
      ...input
    })
    for (const line of LINES) {
      transport.log('INFO', line)
    }
    const failure = await transport
      .flush()
      .then(() => 'none')
      .catch(String)
    return {
      bodies: stub.calls.map(call => call.body),
      dropped,
      failure,
      headers: stub.calls[0]?.headers
    }
  } finally {
    stub.restore()
  }
}

describe('a body function that empties the list it gets', () => {
  test('a failed batch is counted in full', async () => {
    const { dropped } = await send([{ status: 500 }], {})
    expect(dropped).toEqual(['4 send-failed'])
  })

  test('a batch refused with 413 is sent again in halves', async () => {
    const { bodies, dropped } = await send(
      [{ status: 413 }, { status: 200 }],
      {}
    )
    expect(bodies).toEqual([
      'one\ntwo\nthree\nfour\n',
      'one\ntwo\n',
      'three\nfour\n'
    ])
    expect(dropped).toEqual([])
  })

  test('a backend that answers 413 to everything ends the send', async () => {
    const { bodies, dropped } = await send([{ status: 413 }], {})
    expect(bodies).toHaveLength(7)
    expect(dropped).toEqual(['4 rejected'])
  })
})

test('a rejected function that returns a rejected promise is caught', async () => {
  const unhandled: unknown[] = []
  const note = (reason: unknown): void => {
    unhandled.push(reason)
  }
  process.on('unhandledRejection', note)
  try {
    const { dropped } = await send([{ status: 200 }], {
      rejected: () => Promise.reject(new Error('async hook')) as never
    })
    await sleep(10)
    expect(dropped).toEqual([])
    expect(unhandled).toEqual([])
  } finally {
    process.off('unhandledRejection', note)
  }
})

test('a body function that throws undefined still fails the flush', async () => {
  const nothing: unknown = undefined
  const { dropped, failure } = await send([{ status: 200 }], {
    body: () => {
      throw nothing
    }
  })
  expect(failure).toBe('undefined')
  expect(dropped).toEqual(['4 send-failed'])
})

const nothingYet: unknown = undefined

class Payload {
  logs = LINES
}

// `fetch` sends these as an empty body, or as text such as `[object Object]`.
test.each<[string, (entries: LogEntry[]) => unknown, string]>([
  ['an async body', () => Promise.resolve('one'), 'promise'],
  [
    'an async body that rejects',
    () => Promise.reject(new Error('no body')),
    'promise'
  ],
  ['a body without a return', () => nothingYet, 'undefined'],
  ['a body that returns null', () => null, 'null'],
  ['a body that returns its entries', entries => entries, 'array'],
  [
    'a body that returns an array of its own',
    entries => entries.map(({ message }) => ({ message })),
    'array'
  ],
  ['a body that returns an object', () => ({ logs: LINES }), 'object'],
  ['a body that returns a class instance', () => new Payload(), 'object'],
  ['a body that returns a function', () => () => 'one', 'function'],
  ['a body that returns a number', () => 1, 'number']
])('%s is not sent, and its lines are counted', async (_, body, type) => {
  const { bodies, dropped, failure } = await send([{ status: 200 }], {
    body: body as never
  })
  expect(bodies).toEqual([])
  expect(dropped).toEqual(['4 send-failed'])
  expect(failure).toBe(
    `Error: [logixlysia] Test transport: body must return a string, got ${type}`
  )
})

const formOf = (text: string): FormData => {
  const form = new FormData()
  form.set('logs', text)
  return form
}

test.each<[string, (text: string) => unknown]>([
  ['a Uint8Array', text => new TextEncoder().encode(text)],
  ['an ArrayBuffer', text => new TextEncoder().encode(text).buffer],
  ['a Blob', text => new Blob([text])],
  ['a URLSearchParams', text => new URLSearchParams({ logs: text })],
  ['a FormData', formOf],
  ['a ReadableStream', text => new Blob([text]).stream()]
])('a body that returns %s is still sent', async (_, wrap) => {
  const received: string[] = []
  const server = Bun.serve({
    fetch: async request => {
      received.push(await request.text())
      return new Response('{}')
    },
    port: 0
  })
  try {
    const transport = createHttpTransport({
      body: ((entries: LogEntry[]) => wrap(drain(entries))) as never,
      headers: {},
      name: 'Test',
      options: { retries: 0 },
      url: server.url.href
    })
    transport.log('INFO', 'the only line')
    await transport.flush()

    expect(received).toHaveLength(1)
    expect(received[0]?.replaceAll('+', ' ')).toContain('the only line')
  } finally {
    await server.stop(true)
  }
})

test('credentials in the URL work without a headers option', async () => {
  const { headers } = await send([{ status: 200 }], {
    headers: undefined,
    url: 'https://user:fake@ingest.example/v1'
  })
  expect(headers?.authorization).toBe(
    `Basic ${Buffer.from('user:fake').toString('base64')}`
  )
})

// `fetch` takes each of these.
describe.each([
  ['a Headers', () => new Headers({ 'X-Key': 'fake' }), 'fake'],
  ['a list of pairs', () => [['X-Key', 'fake']], 'fake'],
  [
    'a list with a name twice',
    () => [
      ['X-Key', 'fake'],
      ['x-key', 'spare']
    ],
    'fake, spare'
  ],
  ['a Map', () => new Map([['X-Key', 'fake']]), 'fake']
])('headers given as %s', (_, make, value) => {
  const headers = make() as never

  test('go out with a request of your own', async () => {
    const { headers: sent } = await send([{ status: 200 }], { headers })
    expect(new Headers(sent).get('x-key')).toBe(value)
  })

  test('go out with an OTLP request', async () => {
    const stub = stubFetch([{ status: 200 }])
    try {
      const transport = createOtlpTransport({
        endpoint: 'https://otlp.example',
        headers
      })
      transport.log('INFO', 'one')
      await transport.flush()
      expect(new Headers(stub.calls[0]?.headers).get('x-key')).toBe(value)
    } finally {
      stub.restore()
    }
  })
})

test.each([
  ['a list', ['a', 'b'], { 0: 'a', 1: 'b' }],
  ['a text', 'ab', { 0: 'a', 1: 'b' }],
  ['a date', new Date(0), {}]
])('%s given as the fields is still an object', async (_, given, fields) => {
  const stub = stubFetch([])
  try {
    const transport = createHttpTransport({
      body: ([entry]) => JSON.stringify(entry?.meta),
      headers: {},
      name: 'Test',
      options: {},
      url: 'https://ingest.example/v1'
    })
    transport.log('INFO', 'one', given as never)
    await transport.flush()

    expect(stub.calls.map(({ body }) => body)).toEqual([JSON.stringify(fields)])
  } finally {
    stub.restore()
  }
})

test('a header in a list that cannot be sent is named, without its value', () => {
  const headers = [['X-Key', 'fake\nsecret']] as never

  expect(() =>
    createOtlpTransport({ endpoint: 'https://otlp.example', headers })
  ).toThrow(
    /^\[logixlysia\] OTLP transport: header 'X-Key' has a value that is not valid(?!.*secret)/su
  )
})

test('every adapter sends an error logged with null instead of fields', async () => {
  const stub = stubFetch([{ status: 200 }])
  try {
    const adapters = {
      ...everyAdapter(),
      sentryIssues: createSentryTransport({
        dsn: 'https://fake@sentry.example/1',
        issues: true
      })
    }
    for (const transport of Object.values(adapters)) {
      transport.log('ERROR', 'boom', null as never)
    }
    await Promise.all(
      Object.values(adapters).map(transport => transport.flush())
    )
    expect(stub.calls).toHaveLength(Object.keys(adapters).length)
    for (const { body } of stub.calls) {
      expect(body).toContain('boom')
    }
  } finally {
    stub.restore()
  }
})
