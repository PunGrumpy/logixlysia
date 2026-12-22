import { expect, test } from 'bun:test'
import { CHILD_PROCESS_TIMEOUT_MS } from '../_helpers/child-process'
import { runScript } from '../_helpers/run-script'

// In a child, because the failure was an unhandled rejection that ends it.
test.concurrent(
  'a transport whose log() returns something other than a promise does not end the process',
  async () => {
    const { exitCode, stderr, stdout } = await runScript(
      `
      import { Elysia } from 'elysia'
      import { logixlysia } from './src'
      const lines = []
      const app = new Elysia()
        .use(
          logixlysia({
            config: {
              disableInternalLogger: true,
              showStartupMessage: false,
              transports: [
                { log: level => lines.push(level) },
                { log: () => true },
                { log: () => 'sent' }
              ]
            }
          })
        )
        .get('/', () => 'ok')
      const { status } = await app.handle(new Request('http://localhost/'))
      setTimeout(() => console.log(status, lines.join()), 20)
      `,
      { cwd: `${import.meta.dir}/../..` }
    )
    expect({ exitCode, stderr, stdout }).toEqual({
      exitCode: 0,
      stderr: '',
      stdout: '200 INFO\n'
    })
  },
  CHILD_PROCESS_TIMEOUT_MS
)
