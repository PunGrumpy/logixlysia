import { expect, test } from 'bun:test'
import { CHILD_PROCESS_TIMEOUT_MS } from '../_helpers/child-process'
import { runScript } from '../_helpers/run-script'

const packageRoot = `${import.meta.dir}/../..`

/** Each hook a user can give, as an async function that fails. */
const HOOKS = {
  'a requestId.generator': 'config.requestId = { generator: hook }',
  'a sampling.tail.keep':
    'config.sampling = { head: { INFO: 0 }, tail: { keep: hook } }',
  "a waitUntil's own promise": 'config.waitUntil = hook',
  'an adapter onDropped':
    'config.transports = [transport({ onDropped: hook, onError: () => {} })]',
  'an adapter onError': 'config.transports = [transport({ onError: hook })]',
  'an onError':
    "config.transports = [{ log() { throw new Error('sink') } }]; config.onError = hook",
  'the shutdown report':
    'config.transports = [{ log: () => new Promise(() => {}) }]; config.onError = hook'
}

test.concurrent.each(Object.entries(HOOKS))(
  '%s that rejects does not reach the app',
  async (_name, setup) => {
    const { exitCode, stdout } = await runScript(
      `
      import { Elysia } from 'elysia'
      import { createHttpTransport } from './src/http'
      import { flushLogixlysia, logixlysia } from './src'
      process.on('unhandledRejection', error => {
        console.log('UNHANDLED', error.message)
      })
      globalThis.fetch = async () => new Response(null, { status: 400 })
      let called = 0
      const hook = async () => {
        called += 1
        await null
        throw new Error('the hook failed')
      }
      const transport = options =>
        createHttpTransport({
          body: () => '',
          headers: {},
          name: 'x',
          options: { flushIntervalMs: 0, ...options },
          url: 'http://vendor.localhost'
        })
      const config = { disableInternalLogger: true, showStartupMessage: false }
      ${setup}
      const options = { config }
      const app = new Elysia().use(logixlysia(options)).get('/', () => 'ok')
      const { status } = await app.handle(new Request('http://localhost/'))
      await new Promise(resolve => setTimeout(resolve, 50))
      await flushLogixlysia(options, { timeoutMs: 20 })
      console.log(status, called > 0 ? 'called' : 'not called')
      `,
      { cwd: packageRoot }
    )
    expect({ exitCode, stdout }).toEqual({
      exitCode: 0,
      stdout: '200 called\n'
    })
  },
  CHILD_PROCESS_TIMEOUT_MS
)
