import { expect, test } from 'bun:test'
import { flattenMeta } from '../../src/adapters/shared'
import { everyAdapter } from './every-adapter'
import { stubFetch } from './helpers'

test('an empty object is a field of its own, at any depth', () => {
  expect(
    flattenMeta({ context: { prefs: {}, tags: [] }, extra: {}, status: 200 })
  ).toEqual({
    'context.prefs': '{}',
    'context.tags': '[]',
    extra: '{}',
    status: 200
  })
  expect(flattenMeta({})).toEqual({})
})

test('of two fields with one dotted name, the later is sent', () => {
  const nested = { user: { id: 'nested' } }
  const dotted = { 'user.id': 'dotted' }
  expect(flattenMeta({ ...nested, ...dotted })).toEqual({ 'user.id': 'dotted' })
  expect(flattenMeta({ ...dotted, ...nested })).toEqual({ 'user.id': 'nested' })
})

test('every adapter sends a field that holds an empty object', async () => {
  const stub = stubFetch()
  try {
    const names = await Promise.all(
      Object.entries(everyAdapter()).map(async ([name, transport]) => {
        transport.log('INFO', 'saved', { context: { prefs: {} } })
        await transport.flush()
        return name
      })
    )
    const bodies = stub.calls.map(call => call.body)
    expect(bodies).toHaveLength(names.length)
    expect(bodies.filter(body => !body.includes('prefs'))).toEqual([])
  } finally {
    stub.restore()
  }
})
