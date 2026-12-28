import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createHttpTransport } from '../../src/http'
import { createLogger } from '../../src/index'
import type { Logger, SinkErrorContext, Transport } from '../../src/index'
import { sleep } from '../_helpers/sleep'
import { stubFetch } from './helpers'
import type { FetchStub } from './helpers'

let vendor: FetchStub

beforeEach(() => {
  vendor = stubFetch([{ status: 400 }])
})

afterEach(() => {
  vendor.restore()
})

const adapter = (onDropped: () => void): Transport =>
  createHttpTransport({
    body: () => '',
    headers: {},
    name: 'Test',
    options: { maxBatchSize: 1, onDropped, onError: () => {}, retries: 0 },
    url: 'https://ingest.example/v1'
  })

test('the promise of a log() that failed rejects when onDropped logs to the same adapter', async () => {
  const transport = adapter(() => {
    transport.log('ERROR', 'lost')
  })

  await expect(transport.log('INFO', 'request')).rejects.toThrow('HTTP 400')
})

test('config.onError hears of a failed batch once when onDropped logs with the same logger', async () => {
  const failures: SinkErrorContext[] = []
  const request = new Request('http://localhost/')
  const logger: Logger = createLogger({
    config: {
      onError: failure => failures.push(failure),
      transports: [adapter(() => logger.error(request, 'lost'))],
      useTransportsOnly: true
    }
  })
  logger.info(request, 'request')
  await sleep(20)

  // The line of the hook waits for the slot, so its failure goes to the onError
  // of the adapter.
  expect(vendor.calls).toHaveLength(2)
  expect(failures.map(({ sink }) => sink)).toEqual(['transport'])
})
