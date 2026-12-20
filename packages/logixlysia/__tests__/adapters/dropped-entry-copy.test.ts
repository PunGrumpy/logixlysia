import { expect, test } from 'bun:test'
import { createHttpTransport } from '../../src/adapters/shared'
import { stubFetch } from './helpers'

test('an entry a full queue drops is not copied, and a kept one is copied at once', async () => {
  const fetch = stubFetch()
  let copies = 0
  const counted = (value: string) => ({
    toJSON: () => {
      copies += 1
      return value
    }
  })
  const transport = createHttpTransport({
    body: entries => JSON.stringify(entries.map(entry => entry.meta)),
    headers: {},
    name: 'Test',
    options: {
      flushIntervalMs: 60_000,
      maxBatchSize: 1,
      maxPendingBatches: 1,
      onError: () => {}
    },
    url: 'https://ingest.example/v1'
  })

  try {
    transport.log('INFO', 'in flight', { value: counted('first') })
    const kept = { state: 'logged', value: counted('second') }
    transport.log('INFO', 'waiting', kept)
    kept.state = 'changed later'
    expect(copies).toBe(2)

    transport.log('INFO', 'dropped', { value: counted('third') })
    expect(copies).toBe(2)

    await transport.flush()
    expect(fetch.calls.map(call => call.body)).toEqual([
      '[{"value":"first"}]',
      '[{"state":"logged","value":"second"}]'
    ])
  } finally {
    fetch.restore()
  }
})

const openQueue = (dropped: string[]) =>
  createHttpTransport({
    body: entries => entries.map(entry => entry.message).join(','),
    headers: {},
    name: 'Test',
    options: {
      flushIntervalMs: 60_000,
      maxBatchSize: 1,
      maxPendingBatches: 1,
      onDropped: ({ count, reason }) => {
        dropped.push(`${count} ${reason}`)
      },
      onError: () => {}
    },
    url: 'https://ingest.example/v1'
  })

test('an entry that cannot be copied does not cost a waiting one its place', async () => {
  const fetch = stubFetch()
  const dropped: string[] = []
  const transport = openQueue(dropped)
  const unreadable = Object.defineProperty({}, 'value', {
    enumerable: true,
    get: () => {
      throw new Error('unreadable')
    }
  })

  try {
    transport.log('INFO', 'in flight', {})
    transport.log('INFO', 'waiting', {})
    expect(() => transport.log('ERROR', 'broken', unreadable)).toThrow(
      'unreadable'
    )
    expect(dropped).toEqual([])
    await transport.flush()
    expect(fetch.calls.map(call => call.body)).toEqual(['in flight', 'waiting'])
  } finally {
    fetch.restore()
  }
})

test('an entry whose copy logs to the same queue is sent or counted', async () => {
  const fetch = stubFetch()
  const dropped: string[] = []
  const transport = openQueue(dropped)
  const logsItself = (message: string) => ({
    value: {
      toJSON: () => {
        transport.log('INFO', message, {})
        return message
      }
    }
  })

  try {
    transport.log('INFO', 'outer', logsItself('inner'))
    transport.log('ERROR', 'louder', logsItself('refused'))
    expect(dropped).toEqual(['1 queue-full', '1 queue-full'])
    await transport.flush()
    expect(fetch.calls.map(call => call.body)).toEqual(['inner', 'louder'])
  } finally {
    fetch.restore()
  }
})
