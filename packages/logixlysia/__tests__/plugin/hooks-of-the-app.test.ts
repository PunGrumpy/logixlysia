import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Elysia, sse, status } from 'elysia'
import type { AnyElysia } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import type { MemoryTransport } from '../../src/testing'
import { spyConsole } from '../_helpers/console'
import { isElysia2 } from '../_helpers/elysia'
import { layouts } from '../_helpers/layouts'
import { seededRandom } from '../_helpers/seeded'
import { sleep } from '../_helpers/sleep'

let consoleSpy: ReturnType<typeof spyConsole>

// Elysia prints the error of a body that fails.
beforeAll(() => {
  consoleSpy = spyConsole(['error', 'warn'])
})

afterAll(() => {
  consoleSpy.restore()
})

/** Makes what it throws anew, because a `Response` can be read only once. */
const throws = (make: () => unknown) => (): never => {
  throw make()
}

interface Context {
  error?: unknown
  response?: unknown
  responseValue?: unknown
  set: { headers: Record<string, unknown>; status?: number | string }
}

const HANDLERS: Record<string, (context: Context) => unknown> = {
  generator: function* generator() {
    yield 'a'
    yield 'b'
  },
  'generator of events': async function* events() {
    yield sse('1')
    yield sse('2')
  },
  'generator that fails': function* failing() {
    yield 'a'
    throw new Error('mid')
  },
  nothing: () => {},
  object: () => ({ a: 1 }),
  promise: () => Promise.resolve('later'),
  response: () => new Response('r', { headers: { 'x-own': '1' }, status: 202 }),
  'response of events': () =>
    new Response(new Blob(['data: 1\n\n']).stream(), {
      headers: { 'content-type': 'text/event-stream' }
    }),
  'set.headers': ({ set }) => {
    set.headers['x-set'] = '1'
    return 'h'
  },
  'status()': () => status(201, { c: 3 }),
  text: () => 'text',
  'thrown Response': throws(() => new Response('t', { status: 409 })),
  'thrown error': throws(() => new Error('boom')),
  'thrown status()': throws(() => status(418, 'tea'))
}

const HOOKS = [
  'onRequest',
  'onTransform',
  'onBeforeHandle',
  'onAfterHandle',
  'mapResponse',
  'onError',
  'onAfterResponse'
] as const

interface Hook {
  answers?: string
  isAsync: boolean
  isBefore: boolean
  kind: (typeof HOOKS)[number]
}

const planOf = (seed: number) => {
  const { pick, upTo } = seededRandom(seed)
  return {
    handler: pick(Object.keys(HANDLERS)),
    hooks: Array.from({ length: upTo(5) }, (): Hook => ({
      answers: pick([undefined, undefined, undefined, 'text', 'response']),
      isAsync: pick([true, false, false]),
      isBefore: pick([true, false]),
      kind: pick(HOOKS)
    })),
    layout: pick(layouts),
    requestId: pick([true, false]),
    useAsyncLocalStorage: pick([true, false])
  }
}

type Plan = ReturnType<typeof planOf>

const nameOf = (value: unknown): string => {
  if (value instanceof Response) {
    return `Response ${value.status}`
  }
  if (value instanceof Error) {
    return `${value}`
  }
  return typeof (value as { next?: unknown } | undefined)?.next === 'function'
    ? 'iterator'
    : JSON.stringify(value)
}

const see = (..._seen: unknown[]): void => {}

/** A plugin with the hooks of logixlysia, which does nothing in them. */
const idle = (): AnyElysia =>
  new Elysia({ name: 'Idle' })
    .wrap(fetch => fetch)
    .use(
      new Elysia({ name: 'Idle/log' })
        .derive(({ request, route, set }) => {
          see(request, route, set)
          return { log: 1 }
        })
        .as('global')
    )
    .derive(({ request, set }) => {
      see(request, set)
      return { log: 1 }
    })
    .onRequest(({ request, server, set, store }) => {
      see(request, server, set, store)
    })
    .onAfterHandle(({ request, response, responseValue, set }) => {
      see(request, response, responseValue, set)
    })
    .onError(({ error, request, route, set }) => {
      see(error, request, route, set)
    })
    .onAfterResponse(({ request, response, responseValue, set }) => {
      see(request, response, responseValue, set)
    })
    .as((isElysia2 ? 'plugin' : 'scoped') as 'scoped')

const logTo = (transport: MemoryTransport, plan: Plan): AnyElysia =>
  logixlysia({
    config: {
      requestId: plan.requestId,
      transports: [transport],
      useAsyncLocalStorage: plan.useAsyncLocalStorage,
      useTransportsOnly: true
    }
  })

/** What the app's own hooks saw, in order, and what the client got. */
const visit = async (
  { handler, hooks, layout: [, build] }: Plan,
  plugin: () => AnyElysia
) => {
  const seen: string[] = []
  const addHooks = (app: AnyElysia, isBefore: boolean): AnyElysia => {
    for (const { answers, isAsync, kind } of hooks.filter(
      hook => hook.isBefore === isBefore
    )) {
      const run = (context: Context): unknown => {
        const { error, response, responseValue, set } = context
        const headers = Object.keys(set.headers).filter(
          name => name !== 'X-Request-Id'
        )
        seen.push(
          kind === 'onAfterResponse'
            ? kind
            : `${kind} ${nameOf(error)} ${nameOf(responseValue ?? response)} ${set.status} ${headers}`
        )
        return answers && HANDLERS[answers]?.(context)
      }
      const later = async (context: Context): Promise<unknown> => {
        await Promise.resolve()
        return run(context)
      }
      Reflect.apply(app[kind], app, [isAsync ? later : run])
    }
    return app
  }
  const app = build({
    before: root => addHooks(root, true),
    plugin,
    routes: root =>
      addHooks(root, false).get('/', HANDLERS[handler] as never) as AnyElysia
  })
  let answer: unknown
  try {
    const response = await app.handle(new Request('http://localhost/'))
    const headers = [...response.headers].filter(
      ([name]) => name !== 'x-request-id'
    )
    answer = { body: await response.text(), headers, status: response.status }
  } catch (error) {
    answer = `fails with ${error}`
  }
  await sleep(1)
  return { answer, seen }
}

test.each(Array.from({ length: 100 }, (_, seed) => seed))(
  "the app's hooks see the same with and without the plugin (seed %i)",
  async seed => {
    const plan = planOf(seed)
    const memory = createMemoryTransport()

    const bare = await visit(plan, idle)
    const logged = await visit(plan, () => logTo(memory, plan))

    expect(logged).toEqual(bare)
    expect(memory.records.length).toBeLessThanOrEqual(1)
  }
)
