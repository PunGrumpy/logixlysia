import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test
} from 'bun:test'
import path from 'node:path'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import type { Options } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import type { MemoryTransport } from '../../src/testing'
import { CHILD_PROCESS_TIMEOUT_MS } from '../_helpers/child-process'
import { isElysia2 } from '../_helpers/elysia'
import { runScript } from '../_helpers/run-script'
import { sleep } from '../_helpers/sleep'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

const packageRoot = path.join(import.meta.dir, '..', '..')
const RESULT = 'result '
/** Ends a child that hangs well before the test's own timeout. */
const CHILD_KILL_MS = 25_000

/** From 1.4 on Bun hands these to a reader. Before, only it can send them. */
const READS_DIRECT_STREAMS = Bun.semver.satisfies(Bun.version, '>=1.4.0')

const DIRECT_BODIES: [name: string, source: string, fails: boolean][] = [
  [
    'an async generator',
    `(async function* () {
      yield 'data: 1\\n\\n'
      await Bun.sleep(5)
      yield 'data: 2\\n\\n'
    })()`,
    false
  ],
  [
    'an async generator that fails between two chunks',
    `(async function* () {
      yield 'data: 1\\n\\n'
      await Bun.sleep(5)
      throw new Error('upstream died')
    })()`,
    true
  ],
  [
    'an async generator that fails before its first chunk',
    `(async function* () {
      await Bun.sleep(5)
      throw new Error('upstream died')
    })()`,
    true
  ],
  [
    'a direct stream that flushes a chunk and waits',
    `new ReadableStream({
      type: 'direct',
      pull: async controller => {
        controller.write('data: 1\\n\\n')
        await controller.flush()
        await Bun.sleep(20)
        controller.write('data: 2\\n\\n')
        controller.close()
      }
    })`,
    false
  ]
]

interface Setup {
  config: Options['config']
  /** Whether the line waits for the end of the body, where Bun lets it. */
  followsBody: boolean
  headers: Record<string, string>
  /** Source of an app with the plugin, to which `routes` adds the routes. */
  logged: string
}

const SETUPS: [name: string, setup: Setup][] = [
  [
    'at the root',
    {
      config: {},
      followsBody: READS_DIRECT_STREAMS,
      headers: {},
      logged: 'routes => routes(new Elysia().use(plugin))'
    }
  ],
  // Elysia 1.4 skips the plugin's wrap here, so with the id it builds a new
  // `Response`, and it reads the body of a `chunked` one itself.
  [
    'chunked, in group() with a request id',
    {
      config: { requestId: true },
      followsBody: READS_DIRECT_STREAMS && isElysia2,
      headers: { 'transfer-encoding': 'chunked' },
      logged:
        "routes => new Elysia().group('', group => routes(group.use(plugin)))"
    }
  ]
]

// Reading one of these on Bun 1.3 ends or hangs the whole process, so each is
// served from a child of its own. The work is not awaited at the top level,
// where an unhandled rejection would not end the child.
const serverScript = (
  body: string,
  { config, headers, logged }: Setup
): string => `
  import { connect } from 'node:net'
  import { Elysia } from 'elysia'
  import { logixlysia } from './src'
  import { createMemoryTransport } from './src/testing'

  const memory = createMemoryTransport()
  const plugin = logixlysia({
    config: {
      ...${JSON.stringify(config)},
      transports: [memory],
      useTransportsOnly: true
    }
  })
  const ask = async url => {
    const response = await fetch(url)
    const type = response.headers.get('content-type')
    return [response.status, type, await response.text()]
  }
  // fetch() always sends a host. A client of HTTP/1.0 can leave it out.
  const askWithoutHost = targetOf => url => {
    const { promise, resolve } = Promise.withResolvers()
    const client = connect(url.port, url.hostname)
    let text = ''
    client.on('data', chunk => { text += chunk })
    client.on('error', () => {})
    client.on('close', () =>
      resolve(text.replace(/(?:date|x-request-id): .*\\r\\n/gi, ''))
    )
    client.write('GET ' + targetOf(url) + ' HTTP/1.0\\r\\n\\r\\n')
    return promise
  }
  const askPath = askWithoutHost(url => url.pathname)
  const askWholeUrl = askWithoutHost(url => url.href)
  const listen = app => app.listen(0).server.url
  const WAYS = {
    'listen()': [listen, ask],
    'listen(), no host': [listen, askPath],
    'listen(), no host but a whole URL': [listen, askWholeUrl],
    'mount()': [
      app => new URL('/app/', listen(new Elysia().mount('/app', app.fetch))),
      ask
    ],
    'Bun.serve()': [app => Bun.serve({ fetch: app.fetch, port: 0 }).url, ask],
    'Bun.serve(), no host': [
      app => Bun.serve({ fetch: app.fetch, port: 0 }).url,
      askPath
    ]
  }
  const answerOf = async ([serve, send], build) => {
    const url = serve(
      build(app => app
        .get('/', () => new Response(${body}, {
          headers: {
            'content-type': 'text/event-stream',
            ...${JSON.stringify(headers)}
          }
        }))
        .get('/after', () => 'still up')
      )
    )
    const answer = await send(url).catch(error => error.code)
    await Bun.sleep(50)
    return { after: await ask(new URL('after', url)), answer }
  }

  const main = async () => {
    for (const [name, way] of Object.entries(WAYS)) {
      const bare = await answerOf(way, routes => routes(new Elysia()))
      const logged = await answerOf(way, ${logged})
      const lines = memory.records
        .filter(record => record.path === '/')
        .map(({ level, message, status }) => ({ level, message, status }))
      memory.clear()
      console.log(${JSON.stringify(RESULT)} + JSON.stringify({ bare, lines, logged, name }))
    }
    process.exit(0)
  }
  main()
`

interface Served {
  bare: unknown
  lines: unknown[]
  logged: unknown
  name: string
}

describe('a Response over a stream only Bun can read', () => {
  test.concurrent.each(
    SETUPS.flatMap(([place, setup]) =>
      DIRECT_BODIES.map(
        ([name, body, fails]) =>
          [
            name,
            place,
            serverScript(body, setup),
            fails && setup.followsBody
          ] as const
      )
    )
  )(
    'is sent as without the plugin and gets one line: %s, %s',
    async (_name, _place, script, seesFailure) => {
      const { exitCode, stderr, stdout } = await runScript(script, {
        cwd: packageRoot,
        timeout: CHILD_KILL_MS
      })
      const served = stdout
        .split('\n')
        .filter(text => text.startsWith(RESULT))
        .map(text => JSON.parse(text.slice(RESULT.length)) as Served)
      const names = served.map(({ name }) => name)
      if (exitCode !== 0) {
        throw new Error(
          `the server ended with code ${exitCode} after [${names.join('; ')}]: ${stderr}`
        )
      }

      expect(names).toEqual([
        'listen()',
        'listen(), no host',
        'listen(), no host but a whole URL',
        'mount()',
        'Bun.serve()',
        'Bun.serve(), no host'
      ])
      for (const { bare, lines, logged, name } of served) {
        expect({ lines, logged, name }).toEqual({
          lines: [
            seesFailure
              ? { level: 'ERROR', message: 'upstream died', status: 200 }
              : { level: 'INFO', message: '', status: 200 }
          ],
          logged: bare,
          name
        })
      }
    },
    CHILD_PROCESS_TIMEOUT_MS
  )
})

const logTo = (transport: MemoryTransport) =>
  logixlysia({ config: { transports: [transport], useTransportsOnly: true } })

const eventStream = (body: BodyInit | null): Response =>
  new Response(body, { headers: { 'content-type': 'text/event-stream' } })

/** A request no server has received. */
const byHand = (): Request => new Request('http://localhost/')

/** A request with the header that every one from an HTTP/1.1 client has. */
const asReceived = (): Request =>
  new Request('http://localhost/', { headers: { host: 'localhost' } })

const EVENTS = ['data: 1\n\n', 'data: 2\n\n']

const generate = async function* generate(): AsyncGenerator<string> {
  yield EVENTS[0] ?? ''
  await sleep(1)
  yield EVENTS[1] ?? ''
}

const DIRECT_SOURCE: Bun.DirectUnderlyingSource = {
  pull: controller => {
    for (const event of EVENTS) {
      controller.write(event)
    }
    controller.close()
  },
  type: 'direct'
}

const decoder = new TextDecoder()

/** A direct stream gives text to some readers and bytes to others. */
const textOf = (chunk: string | Uint8Array): string =>
  typeof chunk === 'string' ? chunk : decoder.decode(chunk)

const iterate = async (
  body: ReadableStream<string | Uint8Array> | null | undefined
): Promise<string> => {
  let text = ''
  for await (const chunk of body ?? []) {
    text += textOf(chunk)
  }
  return text
}

const drain = async (
  reader: ReadableStreamDefaultReader<string | Uint8Array> | undefined,
  text = ''
): Promise<string> => {
  const next = await reader?.read()
  return next?.value === undefined
    ? text
    : drain(reader, text + textOf(next.value))
}

describe.each<[name: string, body: () => BodyInit]>([
  ['an async generator', () => generate() as unknown as BodyInit],
  [
    'a direct stream',
    () =>
      new ReadableStream(DIRECT_SOURCE as unknown as UnderlyingDefaultSource)
  ]
])('the answer over %s', (_name, body) => {
  describe.each([
    ['a request made by hand', byHand],
    ['a request a server received', asReceived]
  ])('to %s', (_request, get) => {
    test.each<[name: string, consume: (answer: Response) => Promise<string>]>([
      ['text()', answer => answer.text()],
      ['getReader()', answer => drain(answer.body?.getReader())],
      ['for await', answer => iterate(answer.body)],
      ['clone()', answer => answer.clone().text()],
      ['tee()', answer => drain(answer.body?.tee()[1].getReader())],
      [
        'pipeThrough()',
        answer => iterate(answer.body?.pipeThrough(new TransformStream()))
      ]
    ])('can still be read with %s', async (_how, consume) => {
      const inner = createMemoryTransport()
      const outer = createMemoryTransport()
      const app = new Elysia()
        .use(logTo(inner))
        .get('/', () => eventStream(body()))
      // The plugin is also the reader when one app hands on another's answer.
      const front = new Elysia()
        .use(logTo(outer))
        .get('/', () => app.handle(get()))

      expect(await consume(await app.handle(get()))).toBe(EVENTS.join(''))
      expect(await consume(await front.handle(get()))).toBe(EVENTS.join(''))

      await outer.waitFor(record => record.status === 200)
      expect(outer.records).toHaveLength(1)
      expect(inner.records).toHaveLength(2)
    })
  })

  test.each([false, true])(
    'to a request made by hand is logged at its end, app listening: %p',
    async listening => {
      const memory = createMemoryTransport()
      const app = new Elysia()
        .use(logTo(memory))
        .get('/', () => eventStream(body()))
      if (listening) {
        app.listen(0)
      }
      try {
        const answer = await app.handle(byHand())
        expect(memory.records).toHaveLength(0)
        expect(await answer.text()).toBe(EVENTS.join(''))
        await memory.waitFor(record => record.status === 200)
        expect(memory.records).toHaveLength(1)
      } finally {
        if (listening) {
          await app.stop(true)
        }
      }
    }
  )
})

describe('an ordinary stream', () => {
  let dir = ''
  let gate = Promise.withResolvers<undefined>()
  const eventsFile = (): string => path.join(dir, 'events.txt')

  /** Sends one event. The other waits for the gate, so it cannot end early. */
  const gated = (): ReadableStream<string> => {
    const left = [...EVENTS]
    return new ReadableStream({
      pull: async controller => {
        if (left.length < EVENTS.length) {
          await gate.promise
        }
        const event = left.shift()
        if (event === undefined) {
          controller.close()
        } else {
          controller.enqueue(event)
        }
      }
    })
  }
  const upstream = Bun.serve({ fetch: () => new Response(gated()), port: 0 })
  const child = (): ReadableStream<Uint8Array> => {
    const { stdin, stdout } = Bun.spawn(['cat'], { stdin: 'pipe' })
    const send = async (): Promise<void> => {
      await gate.promise
      stdin.write(EVENTS.join(''))
      await stdin.end()
    }
    void send()
    return stdout
  }

  beforeAll(async () => {
    dir = await createTempDir()
    await Bun.write(eventsFile(), EVENTS.join(''))
  })
  beforeEach(() => {
    gate = Promise.withResolvers()
  })
  afterAll(async () => {
    await upstream.stop(true)
    await removeTempDir(dir)
  })

  test.each<[name: string, body: () => BodyInit | Promise<Response>]>([
    ['from fetch()', () => fetch(upstream.url)],
    ['of a file', () => Bun.file(eventsFile()).stream()],
    ['of a child process', child],
    ['from pipeThrough()', () => gated().pipeThrough(new TransformStream())],
    ['from tee()', () => gated().tee()[1]]
  ])('is held to its end: %s', async (_name, source) => {
    const memory = createMemoryTransport()
    const app = new Elysia().use(logTo(memory)).get('/', async () => {
      const body = await source()
      return eventStream(body instanceof Response ? body.body : body)
    })

    const answer = await app.handle(asReceived())
    expect(memory.records).toHaveLength(0)
    gate.resolve(undefined)
    expect(await answer.text()).toBe(EVENTS.join(''))

    await memory.waitFor(record => record.status === 200)
    expect(memory.records).toHaveLength(1)
  })

  test('is held to its end: of an upload', async () => {
    const memory = createMemoryTransport()
    const app = new Elysia()
      .use(logTo(memory))
      .post('/', async ({ request }) => {
        // By then its first event is in.
        await sleep(5)
        return eventStream(request.body)
      })
      .listen(0)
    try {
      const answer = await fetch(app.server?.url ?? '', {
        body: gated().pipeThrough(new TextEncoderStream()),
        method: 'POST'
      })
      expect(memory.records).toHaveLength(0)
      gate.resolve(undefined)
      expect(await answer.text()).toBe(EVENTS.join(''))

      await memory.waitFor(record => record.status === 200)
      expect(memory.records).toHaveLength(1)
    } finally {
      await app.stop(true)
    }
  })

  test('that is locked is handed on as it is and logged at once', async () => {
    const memory = createMemoryTransport()
    const returned = eventStream(gated())
    const reader = returned.body?.getReader()
    const app = new Elysia().use(logTo(memory)).get('/', () => returned)

    const answer = await app.handle(asReceived())

    expect(answer.body).toBe(returned.body)
    expect(memory.records).toMatchObject([{ level: 'INFO', status: 200 }])
    gate.resolve(undefined)
    expect(await drain(reader)).toBe(EVENTS.join(''))
  })
})
