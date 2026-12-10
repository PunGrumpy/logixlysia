import { expect, mock, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { awaitOpen } from '../_helpers/await-open'
import { websocketCapability } from '../_helpers/elysia'
import { waitFor } from '../_helpers/wait-for'

const LIFECYCLE = ['WebSocket opened', 'WebSocket message', 'WebSocket closed']

interface LogRecord {
  context?: Record<string, unknown>
  request?: { method?: string }
}

const runConnection = async (requestId: boolean) => {
  const transport = mock(
    (_level: unknown, _message: unknown, _meta?: unknown) => {}
  )
  const plugin = logixlysia({
    config: {
      disableFileLogging: true,
      disableInternalLogger: true,
      requestId,
      showStartupMessage: false,
      transports: [{ log: transport }]
    }
  })
  const app = new Elysia()
    .use(websocketCapability())
    .use(plugin)
    .ws('/chat', { ...plugin.wrapWs('/chat', { message() {} }) })
    .listen(0)

  try {
    const port = app.server?.port
    if (port === undefined) {
      throw new Error('server did not start')
    }
    const socket = new WebSocket(`ws://localhost:${port}/chat`)
    await awaitOpen(socket)
    socket.send('hi')
    await waitFor(() =>
      transport.mock.calls.some(call => call[1] === 'WebSocket message')
    )
    socket.close()

    const recordOf = (message: string): LogRecord | undefined =>
      transport.mock.calls.find(call => call[1] === message)?.[2] as
        | LogRecord
        | undefined
    const upgradeRecord = (): LogRecord | undefined =>
      transport.mock.calls
        .map(call => call[2] as LogRecord | undefined)
        .find(record => record?.request?.method === 'GET')
    await waitFor(
      () =>
        recordOf('WebSocket closed') !== undefined &&
        upgradeRecord() !== undefined
    )
    return {
      lifecycle: LIFECYCLE.map(message => recordOf(message)),
      upgrade: upgradeRecord()
    }
  } finally {
    await app.stop()
  }
}

test('lifecycle lines carry the request id of the upgrade request', async () => {
  const { lifecycle, upgrade } = await runConnection(true)

  const requestId = upgrade?.context?.requestId
  expect(typeof requestId).toBe('string')
  for (const record of lifecycle) {
    expect(record?.context?.requestId).toBe(requestId)
    expect(typeof record?.context?.wsId).toBe('string')
  }
})

test('lifecycle lines have no request id when the option is off', async () => {
  const { lifecycle } = await runConnection(false)

  for (const record of lifecycle) {
    expect(record).toBeDefined()
    expect(record?.context).not.toHaveProperty('requestId')
  }
})
