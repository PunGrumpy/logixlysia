import { expect, test } from 'bun:test'
import type { FileHandle } from 'node:fs/promises'
import { open } from 'node:fs/promises'
import path from 'node:path'
import { flushLogixlysia } from '../../src'
import type { Options, SinkErrorContext } from '../../src/interfaces'
import { createLogger } from '../../src/logger'
import { createMockRequest } from '../_helpers/request'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

// A network disk reports the write it could not keep when the file is closed.
test.each([{ close: true }, { close: true, timeoutMs: 5000 }])(
  'a log file that fails to close is reported by flushLogixlysia with %j',
  async how => {
    const dir = await createTempDir()
    const failure = new Error('EIO')
    const reported: SinkErrorContext[] = []
    const options: Options = {
      config: {
        disableInternalLogger: true,
        logFilePath: path.join(dir, 'app.log'),
        onError: context => {
          reported.push(context)
        }
      }
    }
    const probe = await open(path.join(dir, 'probe'), 'a')
    const prototype = Object.getPrototypeOf(probe) as FileHandle
    await probe.close()
    const { close: realClose } = prototype
    try {
      // Files that other tests left open would be reported too.
      await flushLogixlysia(options, { close: true })
      createLogger(options).info(createMockRequest(), 'hello')
      await flushLogixlysia(options)
      prototype.close = async function close() {
        await realClose.call(this)
        throw failure
      }
      await flushLogixlysia(options, how)
    } finally {
      prototype.close = realClose
      await removeTempDir(dir)
    }
    expect(reported).toEqual([{ error: failure, sink: 'file' }])
  }
)
