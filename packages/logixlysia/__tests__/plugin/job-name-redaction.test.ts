import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { createMockRequest } from '../_helpers/request'
import { waitFor } from '../_helpers/wait-for'

const KEY = `ghp_${'a1B2'.repeat(9)}`

const setup = () => {
  const memory = createMemoryTransport()
  const plugin = logixlysia({
    config: {
      autoRedact: true,
      requestId: false,
      showStartupMessage: false,
      transports: [memory],
      useTransportsOnly: true
    }
  })
  return { memory, plugin, text: () => JSON.stringify(memory.records) }
}

test.each([
  ['after a line break', `sync\n${KEY}`, KEY],
  ['after a tab', `sync\t${KEY}`, KEY],
  [
    'where the name is cut',
    `${'x '.repeat(500)}postgres://a:s3cr3tpw0000000@db/x`,
    's3cr3tpw'
  ]
])('a secret in a job name is masked %s', async (_, name, secret) => {
  const { plugin, text } = setup()
  await plugin.runJob(name, async log => {
    await log.fork('mail', () => {})
  })
  expect(text()).toContain('/mail')
  expect(text()).not.toContain(secret)
})

test("a fork's line masks its parent's path as the access line does", async () => {
  const { memory, plugin, text } = setup()
  const app = new Elysia().use(plugin).get('/u/:email', ({ log }) => {
    void log.fork('mail', () => {})
    return 'ok'
  })
  await app.handle(createMockRequest('http://localhost/u/jo%40x.com'))
  await waitFor(() => memory.records.length === 2)
  expect(text()).toContain('"path":"/u/%5BREDACTED%5D"')
  expect(text()).not.toContain('jo%40x.com')
})
