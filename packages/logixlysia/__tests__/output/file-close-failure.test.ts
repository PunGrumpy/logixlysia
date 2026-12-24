import { afterEach, beforeEach, expect, test } from 'bun:test'
import type { FileHandle } from 'node:fs/promises'
import { open } from 'node:fs/promises'
import path from 'node:path'
import { flushLogixlysia } from '../../src'
import type { Options, SinkErrorContext } from '../../src/interfaces'
import { createLogger } from '../../src/logger'
import { createMockRequest } from '../_helpers/request'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

const failure = new Error('EIO')

/**
 * While `run` runs, every file is closed and says it failed, as a network disk
 * does for a write it could not keep.
 */
const withFailingCloses = async (
  dir: string,
  run: () => Promise<void>
): Promise<void> => {
  const probe = await open(path.join(dir, 'probe'), 'a')
  const prototype = Object.getPrototypeOf(probe) as FileHandle
  await probe.close()
  const { close: realClose } = prototype
  prototype.close = async function close() {
    await realClose.call(this)
    throw failure
  }
  try {
    await run()
  } finally {
    prototype.close = realClose
  }
}

/** An app that logs to `filePath`, and what it has been told. */
const appOf = async (filePath: string) => {
  const reported: SinkErrorContext[] = []
  const options: Options = {
    config: {
      disableInternalLogger: true,
      logFilePath: filePath,
      onError: context => {
        reported.push(context)
      }
    }
  }
  createLogger(options).info(createMockRequest(), 'hello')
  await flushLogixlysia(options)
  return { options, reported }
}

let dir = ''

beforeEach(async () => {
  // Files that other tests left open would be reported too.
  await flushLogixlysia({}, { close: true })
  dir = await createTempDir()
})
afterEach(() => removeTempDir(dir))

test.each([{ close: true }, { close: true, timeoutMs: 5000 }])(
  'a log file that fails to close is reported by flushLogixlysia with %j',
  async how => {
    const { options, reported } = await appOf(path.join(dir, 'app.log'))
    await withFailingCloses(dir, () => flushLogixlysia(options, how))
    expect(reported).toEqual([{ error: failure, sink: 'file' }])
  }
)

test('a file that fails to close is reported to the app that wrote it', async () => {
  const first = await appOf(path.join(dir, 'first.log'))
  const second = await appOf(path.join(dir, 'second.log'))
  await withFailingCloses(dir, () =>
    flushLogixlysia(first.options, { close: true })
  )
  expect(first.reported).toEqual([{ error: failure, sink: 'file' }])
  expect(second.reported).toEqual([{ error: failure, sink: 'file' }])
})
