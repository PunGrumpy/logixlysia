import { expect, test } from 'bun:test'
import path from 'node:path'
import type { AnyElysia } from 'elysia'
import { logixlysia, useLogger as currentLogger } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { CHILD_PROCESS_TIMEOUT_MS } from '../_helpers/child-process'
import { layouts } from '../_helpers/layouts'
import { runScript } from '../_helpers/run-script'
import { seededRandom } from '../_helpers/seeded'
import { sleep } from '../_helpers/sleep'

const packageRoot = path.join(import.meta.dir, '..', '..')

const REQUESTS = 40
const KINDS = ['awaits', 'answers-at-once'] as const

const say = (place: string, request: Request): void =>
  currentLogger().info(`${place} of ${new URL(request.url).pathname}`)

// Before 1.4 Bun kept the scope that a server callback entered for whatever ran
// next: another request, or a timer that belongs to none.
test.each(
  layouts.flatMap(([layout, build]) =>
    [0, 1, 2].map(seed => [layout, seed, build] as const)
  )
)(
  'useLogger() never returns the logger of another request (%s, seed %d)',
  async (_layout, seed, build) => {
    const { pick, upTo } = seededRandom(seed)
    const memory = createMemoryTransport()
    const app = build({
      before: root => root,
      plugin: () =>
        logixlysia({
          config: {
            transports: [memory],
            useAsyncLocalStorage: true,
            useTransportsOnly: true
          }
        }),
      routes: module =>
        module
          .onAfterHandle(({ request }) => {
            say('afterHandle', request)
          })
          .onAfterResponse(({ request }) => {
            say('afterResponse', request)
          })
          .get('/awaits/:id', async ({ request }) => {
            await sleep(5)
            say('handler', request)
            return 'ok'
          })
          .get('/answers-at-once/:id', ({ request }) => {
            say('handler', request)
            return 'ok'
          })
    }) as AnyElysia
    const paths = Array.from(
      { length: REQUESTS },
      (_, id) => `/${pick([...KINDS])}/${id}`
    )
    const waits = paths.map(() => upTo(8))
    const timer = setInterval(() => {
      currentLogger().info('timer of no request')
    }, 1)
    app.listen(0)
    try {
      await Promise.all(
        paths.map(async (url, index) => {
          await sleep(waits[index] ?? 0)
          const answer = await fetch(new URL(url, app.server?.url))
          await answer.text()
        })
      )
      await sleep(10)
    } finally {
      clearInterval(timer)
      await app.stop(true)
    }

    const said = memory.filter(({ message }) => message.includes(' of '))
    expect(
      said
        .filter(line => !line.message.endsWith(` of ${line.path}`))
        .map(line => `${line.path} got "${line.message}"`)
    ).toEqual([])
    expect(
      said.filter(({ message }) => message.startsWith('handler')).length
    ).toBe(REQUESTS)
  }
)

test(
  'a request does not end a server whose entry file still awaits',
  async () => {
    const { exitCode, stderr, stdout } = await runScript(
      `
        import { Elysia } from 'elysia'
        import { logixlysia } from './src'

        const plugin = logixlysia({
          config: { disableInternalLogger: true, useAsyncLocalStorage: true }
        })
        const app = new Elysia()
          .group('', group => group.use(plugin).get('/', () => 'ok'))
          .listen(0)
        setTimeout(() => fetch(app.server.url), 1)
        await Bun.sleep(100)
        await Bun.sleep(1)
        console.log('ready')
        process.exit(0)
      `,
      { cwd: packageRoot }
    )

    expect({ exitCode, stdout: stdout.trim() }, stderr).toEqual({
      exitCode: 0,
      stdout: 'ready'
    })
  },
  CHILD_PROCESS_TIMEOUT_MS
)
