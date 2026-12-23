import { expect, test } from 'bun:test'
import { withRedaction } from '../../src/desertant'
import type { NeuralRedactor } from '../../src/desertant'

test('a call group that returns nothing costs its own record, not every later one', async () => {
  let groups = 0
  const model = {
    redaction: (text: string) => Promise.resolve({ redactedText: text }),
    withCallGroup: (body: (group: string) => Promise<unknown>) => {
      groups += 1
      return groups === 2 ? Promise.resolve() : body('group')
    }
  } as unknown as NeuralRedactor
  const delivered: string[] = []
  const dropped: unknown[] = []
  const transport = withRedaction(
    {
      log: (_level, message) => {
        delivered.push(message)
      }
    },
    model,
    { onDropped: info => dropped.push(info), onError: () => {} }
  )
  for (const message of ['one', 'two', 'three']) {
    transport.log('INFO', message)
  }
  await Promise.allSettled([transport.flush()])

  expect(delivered).toEqual(['one', 'three'])
  expect(dropped).toEqual([{ count: 1, reason: 'redaction-failed' }])
})
