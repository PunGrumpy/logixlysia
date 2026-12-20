import { expect, test } from 'bun:test'
import { flushAll, holdFlushes } from '../../src/output/shutdown'

test('a flush starts only once the lines that are due are written', async () => {
  const steps: string[] = []
  const transport = {
    flush: () => {
      steps.push('flushed')
      return Promise.resolve()
    },
    log: () => {}
  }
  const options = { config: { transports: [transport] } }
  const { promise, resolve }: PromiseWithResolvers<void> =
    Promise.withResolvers()

  const held = holdFlushes(promise)
  const flushed = flushAll(options)
  await Bun.sleep(5)
  expect(steps).toEqual([])

  steps.push('written')
  resolve()
  await Promise.all([held, flushed])
  expect(steps).toEqual(['written', 'flushed'])

  await flushAll(options)
  expect(steps).toEqual(['written', 'flushed', 'flushed'])
})
