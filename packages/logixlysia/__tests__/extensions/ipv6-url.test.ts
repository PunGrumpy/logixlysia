import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { spyConsole } from '../_helpers/console'
import { waitFor } from '../_helpers/wait-for'

test.each([
  ['banner', '::1'],
  ['banner', '::'],
  ['simple', '::1'],
  ['simple', '[::1]'],
  ['simple', '127.0.0.1']
] as const)(
  'the %s startup message shows the URL of a server on %s',
  async (startupMessageFormat, hostname) => {
    const { restore, spies } = spyConsole(['log'])
    const app = new Elysia()
      .use(logixlysia({ config: { startupMessageFormat } }))
      .listen({ hostname, port: 0 })
    try {
      // Elysia 2 prints it a turn after `listen` returns.
      await waitFor(() => spies.log.mock.calls.length > 0)
      const shown = String(spies.log.mock.calls[0]?.[0])
      const [url] = /http:\S+/u.exec(shown) ?? []

      expect(URL.canParse(url ?? '')).toBe(true)
      expect(new URL(url ?? '').href).toBe(String(app.server?.url))
    } finally {
      restore()
      await app.stop(true)
    }
  }
)
