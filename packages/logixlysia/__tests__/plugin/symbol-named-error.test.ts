import { expect, test } from 'bun:test'
import path from 'node:path'
import { CHILD_PROCESS_TIMEOUT_MS } from '../_helpers/child-process'
import { runScript } from '../_helpers/run-script'

const packageRoot = path.join(import.meta.dir, '..', '..')

const PATHS = ['/thrown', '/class', '/cause', '/errors', '/context', '/raw']

/**
 * Answers a request for each way an error can reach the log. The app prints
 * each error itself too, which must stay as safe as it is without the logger.
 */
const runApp = async (field: string, config?: { autoRedact: boolean }) => {
  const { exitCode, stdout } = await runScript(
    `
      import { Elysia } from 'elysia'
      import { logixlysia } from './src'
      import { createMemoryTransport } from './src/testing'
      import { stringifyForLog } from './src/utils/json'
      class Declined extends Error {}
      Declined.prototype.${field} = Symbol('declined')
      const cause = new Error('refused')
      const failure = () =>
        Object.assign(new Error('boom', { cause }), {
          code: 'E1',
          ${field}: Symbol('declined')
        })
      const memory = createMemoryTransport()
      const config = ${JSON.stringify(config) ?? 'undefined'}
      const app = new Elysia()
      if (config) {
        app.use(logixlysia({ config: { ...config, transports: [memory] } }))
      }
      app
        .onError(({ error }) => { console.error(error) })
        .get('/thrown', () => { throw failure() })
        .get('/class', () => {
          throw Object.assign(new Declined(undefined, { cause }), { code: 'E1' })
        })
        .get('/cause', () => { throw new Error('outer', { cause: failure() }) })
        .get('/errors', () => { throw new AggregateError([failure()], 'outer') })
        .get('/context', ({ log }) => {
          const error = failure()
          log?.error('handled', { error })
          console.error(error)
          return 'ok'
        })
        .get('/raw', ({ request, store }) => {
          const error = failure()
          store?.logger?.log('ERROR', request, { error }, store)
          console.error(error)
          return 'ok'
        })
        .listen(0)
      for (const path of ${JSON.stringify(PATHS)}) {
        const { status } = await fetch(new URL(path, app.server.url))
        console.log('answered', path, status)
      }
      for (const { level, meta, path } of memory.records) {
        const line = stringifyForLog(meta)
        if (level === 'ERROR' && line.includes('"code":"E1"') && line.includes('refused')) {
          console.log('logged', path)
        }
      }
      process.exit(0)
    `,
    { cwd: packageRoot }
  )
  const linesOf = (label: string): string[] =>
    stdout.split('\n').filter(line => line.startsWith(label))
  return {
    answered: linesOf('answered'),
    exitCode,
    logged: linesOf('logged')
  }
}

// Bun 1.3 dies when it has to write a symbol into the stack of an error.
test.concurrent.each(['name', 'message'])(
  'an error whose %s is a symbol is logged and the app lives on',
  async field => {
    const [silent, ...logging] = await Promise.all([
      runApp(field),
      runApp(field, { autoRedact: false }),
      runApp(field, { autoRedact: true })
    ])
    expect(silent).toMatchObject({ exitCode: 0, logged: [] })
    expect(silent.answered).toHaveLength(PATHS.length)
    for (const run of logging) {
      expect(run).toEqual({
        ...silent,
        logged: PATHS.map(route => `logged ${route}`)
      })
    }
  },
  CHILD_PROCESS_TIMEOUT_MS
)

test.concurrent(
  'an error whose name is a symbol can hold the fields of a line',
  async () => {
    const { exitCode, stdout } = await runScript(
      `
        import { Elysia } from 'elysia'
        import { logixlysia } from './src'
        import { createMemoryTransport } from './src/testing'
        const failure = code =>
          Object.assign(new Error('boom'), { [code]: 1, name: Symbol('declined') })
        const memory = createMemoryTransport()
        const app = new Elysia()
          .use(logixlysia({
            config: { enrichers: [() => failure('enriched')], transports: [memory] }
          }))
          .get('/', ({ log }) => {
            log.error('declined', failure('logged'))
            return 'ok'
          })
          .listen(0)
        // The first copy of such an error throws, and the second ends Bun 1.3.
        for (const path of ['/', '/']) {
          await (await fetch(new URL(path, app.server.url))).text()
        }
        for (const { level, meta } of memory.records) {
          console.log('context', level, Object.keys(meta.context).join())
        }
        process.exit(0)
      `,
      { cwd: packageRoot }
    )
    expect(exitCode).toBe(0)
    expect(stdout.match(/^context .*/gmu)).toEqual([
      'context ERROR enriched,logged',
      'context INFO enriched',
      'context ERROR enriched,logged',
      'context INFO enriched'
    ])
  },
  CHILD_PROCESS_TIMEOUT_MS
)
