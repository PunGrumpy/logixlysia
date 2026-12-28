import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { createHttpTransport } from '../../src/http'
import { logixlysia } from '../../src/index'
import { CHILD_PROCESS_TIMEOUT_MS } from '../_helpers/child-process'
import { runScript } from '../_helpers/run-script'
import { sleep } from '../_helpers/sleep'
import { createDroppingApp, HOOKS_THAT_LOG } from './dropping-app'
import type { HookThatLogs } from './dropping-app'
import { stubFetch } from './helpers'

const WARM_UP = 5
const ENOUGH = 50
const DOWN = { headers: { 'retry-after': '3000' }, status: 503 }

test.each(HOOKS_THAT_LOG)(
  '$loss is called once for each lost line when it logs $when',
  async hook => {
    const stub = stubFetch(
      hook.loss.endsWith('rejects each entry') ? undefined : [DOWN]
    )
    try {
      const { callsAfter } = createDroppingApp(hook, ENOUGH)

      expect(await callsAfter(WARM_UP)).toBeLessThanOrEqual(WARM_UP)
      expect(await callsAfter(3)).toBe(3)
    } finally {
      stub.restore()
    }
  }
)

const LOOPS_WITHOUT_A_WAIT: HookThatLogs[] = [
  { loss: 'the onDropped of a full adapter', when: 'after an await' },
  {
    loss: 'the onDropped of a full adapter behind a model that answers at once',
    when: 'at once'
  },
  { loss: 'the onDropped of a full withRedaction', when: 'after an await' },
  {
    loss: 'the onDropped of an adapter that cannot build its requests',
    when: 'at once'
  }
]

// In a child, because the failure is a process that never gets to its next timer.
test.concurrent.each(LOOPS_WITHOUT_A_WAIT)(
  'a process answers its requests while $loss logs $when',
  async hook => {
    const { exitCode, stderr, stdout } = await runScript(
      `
      import { createDroppingApp } from './__tests__/adapters/dropping-app'
      globalThis.fetch = async () =>
        new Response('', { headers: { 'retry-after': '3000' }, status: 503 })
      const { callsAfter } = createDroppingApp(${JSON.stringify(hook)})
      await callsAfter(${WARM_UP})
      console.log(await callsAfter(3))
      process.exit()
      `,
      { cwd: `${import.meta.dir}/../..`, timeout: 10_000 }
    )
    expect({ exitCode, stderr, stdout }).toEqual({
      exitCode: 0,
      stderr: '',
      stdout: '3\n'
    })
  },
  CHILD_PROCESS_TIMEOUT_MS
)

test('a line that the onError of an adapter logs is counted when it is lost, also when a line of onDropped led to it', async () => {
  const logged = { onDropped: 0, onError: 0 }
  let lost = 0
  const say = (hook: keyof typeof logged) => {
    if (logged[hook] < ENOUGH) {
      logged[hook] += 1
      plugin.store.logger.error(new Request('http://localhost/'), hook)
    }
  }
  const plugin = logixlysia({
    config: {
      onError: () => {},
      transports: [
        createHttpTransport({
          body: () => {
            throw new Error('down')
          },
          headers: {},
          name: 'Test',
          options: {
            flushIntervalMs: 1,
            onDropped: ({ count }) => {
              lost += count
              setTimeout(() => say('onDropped'), 5)
            },
            onError: () => {
              if (logged.onDropped > 0 && logged.onError < 3) {
                say('onError')
              }
            }
          },
          url: 'https://ingest.example/v1'
        })
      ],
      useTransportsOnly: true
    }
  })
  const app = new Elysia().use(plugin).get('/', () => 'ok')
  await app.handle(new Request('http://localhost/'))
  await sleep(200)

  expect(logged.onError).toBe(3)
  expect(lost).toBe(1 + logged.onError)
})

test('an onDropped that logs two lines apart is called once when every second request fails', async () => {
  const stub = stubFetch(
    Array.from({ length: ENOUGH }, (_, index) => ({
      status: index % 2 === 0 ? 400 : 200
    }))
  )
  try {
    let calls = 0
    const log = async (message: string): Promise<void> => {
      try {
        await transport.log('WARNING', message)
      } catch {
        // Every second request fails.
      }
    }
    const transport = createHttpTransport({
      body: () => '',
      headers: {},
      name: 'Test',
      options: {
        maxBatchSize: 1,
        onDropped: () => {
          calls += 1
          for (const wait of [1, 20]) {
            setTimeout(() => log('lost'), wait)
          }
        },
        onError: () => {}
      },
      url: 'https://ingest.example/v1'
    })
    await log('request')
    await sleep(200)

    expect(calls).toBe(1)
    expect(stub.calls).toHaveLength(3)
  } finally {
    stub.restore()
  }
})

const REFUSALS = {
  'fails its request': { status: 400 },
  'rejects the entry': { body: '{"rejected":1}', status: 200 }
}

test.each(Object.entries(REFUSALS))(
  'an onDropped that logs after the vendor took another line is not called when the vendor then %s',
  async (_how, refusal) => {
    const stub = stubFetch([refusal, { status: 200 }, refusal])
    try {
      const { promise: isBack, resolve: comeBack }: PromiseWithResolvers<void> =
        Promise.withResolvers()
      const lost: number[] = []
      const transport = createHttpTransport({
        body: () => '',
        headers: {},
        name: 'Test',
        options: {
          onDropped: async ({ count }) => {
            lost.push(count)
            await isBack
            transport.log('WARNING', 'lost')
          },
          onError: () => {}
        },
        rejected: response =>
          (response as { rejected?: number }).rejected
            ? { count: 1 }
            : undefined,
        url: 'https://ingest.example/v1'
      })
      const send = async (): Promise<void> => {
        try {
          await transport.flush()
        } catch {
          // The vendor refused it.
        }
      }
      transport.log('INFO', 'first')
      await send()
      transport.log('INFO', 'second')
      await send()
      comeBack()
      await sleep(1)
      await send()

      expect(stub.calls).toHaveLength(3)
      expect(lost).toEqual([1])
    } finally {
      stub.restore()
    }
  }
)
