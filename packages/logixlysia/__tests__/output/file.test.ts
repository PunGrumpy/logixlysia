import { describe, expect, mock, test } from 'bun:test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type {
  Options,
  RequestInfo,
  SinkErrorContext
} from '../../src/interfaces'
import { logToFile } from '../../src/output/file'
import { flushAllFileSinks } from '../../src/output/file-sink'
import { spyConsole } from '../_helpers/console'
import { permBits } from '../_helpers/perm-bits'
import { precomputedFor } from '../_helpers/precomputed'
import { createMockRequest } from '../_helpers/request'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

const MESSAGE_ID_REGEX = /msg-(?<id>\d+)$/u

describe('logToFile', () => {
  test('writes to file and creates directories', async () => {
    const dir = await createTempDir()
    try {
      const filePath = path.join(dir, 'logs', 'app.log')
      const options: Options = { config: {} }

      const request = createMockRequest('http://localhost/test')
      await logToFile({
        data: { message: 'hello' },
        filePath,
        level: 'INFO',
        options,
        precomputed: precomputedFor(request),
        request,
        store: { beforeTime: 0n }
      })

      const content = await fs.readFile(filePath, 'utf-8')
      expect(content).toContain('hello')
    } finally {
      await removeTempDir(dir)
    }
  })

  test.each(['useTransportsOnly', 'disableFileLogging'] as const)(
    'writes no file under %s',
    async flag => {
      const dir = await createTempDir()
      try {
        const request = createMockRequest('http://localhost/test')
        await logToFile({
          data: { message: 'hello' },
          filePath: path.join(dir, 'app.log'),
          level: 'INFO',
          options: { config: { [flag]: true } },
          precomputed: precomputedFor(request),
          request,
          store: { beforeTime: 0n }
        })

        expect(await fs.readdir(dir)).toEqual([])
      } finally {
        await removeTempDir(dir)
      }
    }
  )

  test('rotates and compresses when configured', async () => {
    const dir = await createTempDir()
    try {
      const filePath = path.join(dir, 'logs', 'rotate.log')
      const options: Options = {
        config: {
          logRotation: { compress: true, compression: 'gzip', maxSize: 1 }
        }
      }

      const request = createMockRequest('http://localhost/test')
      await logToFile({
        data: { message: 'x'.repeat(50) },
        filePath,
        level: 'INFO',
        options,
        precomputed: precomputedFor(request),
        request,
        store: { beforeTime: 0n }
      })

      await flushAllFileSinks()
      const files = await fs.readdir(path.join(dir, 'logs'))
      const hasGz = files.some(
        name => name.startsWith('rotate.log.') && name.endsWith('.gz')
      )
      expect(hasGz).toBe(true)
    } finally {
      await removeTempDir(dir)
    }
  })

  test('includes query parameters when enabled', async () => {
    const dir = await createTempDir()
    try {
      const filePath = path.join(dir, 'logs', 'query.log')
      const options: Options = {
        config: { logQueryParams: true }
      }

      const request = createMockRequest('http://localhost/api/test?user=123')
      await logToFile({
        data: { message: 'msg' },
        filePath,
        level: 'INFO',
        options,
        precomputed: precomputedFor(request),
        request,
        store: { beforeTime: 0n }
      })

      const content = await fs.readFile(filePath, 'utf-8')
      expect(content).toContain('/api/test?user=123')
    } finally {
      await removeTempDir(dir)
    }
  })

  test('sanitizes newlines in message to prevent log-line injection', async () => {
    const dir = await createTempDir()
    try {
      const filePath = path.join(dir, 'logs', 'inject.log')
      const options: Options = { config: {} }

      const request = createMockRequest('http://localhost/test')
      await logToFile({
        data: { message: 'line1\nFAKE INFO line2' },
        filePath,
        level: 'INFO',
        options,
        precomputed: precomputedFor(request),
        request,
        store: { beforeTime: 0n }
      })

      const content = await fs.readFile(filePath, 'utf-8')
      const lines = content.split('\n').filter(line => line.length > 0)
      expect(lines.length).toBe(1)
      expect(content).toContain('line1\\nFAKE INFO line2')
    } finally {
      await removeTempDir(dir)
    }
  })

  test('strips control characters from a malformed request URL', async () => {
    const dir = await createTempDir()
    try {
      const filePath = path.join(dir, 'logs', 'malformed-url.log')
      const options: Options = { config: {} }
      const request = {
        headers: new Headers(),
        method: 'GET',
        url: 'not a url\u001B[31m'
      } as RequestInfo

      await logToFile({
        data: { message: 'hello' },
        filePath,
        level: 'INFO',
        options,
        precomputed: precomputedFor(request),
        request,
        store: { beforeTime: 0n }
      })

      const content = await fs.readFile(filePath, 'utf-8')
      expect(content).toContain(' GET not a url[31m - 0.00ms hello')
      expect(content).not.toContain('\u001B')
    } finally {
      await removeTempDir(dir)
    }
  })

  test('creates log files with 0600 mode and directories with 0700 mode by default', async () => {
    const dir = await createTempDir()
    try {
      const filePath = path.join(dir, 'logs', 'perms.log')
      const options: Options = { config: {} }

      const request = createMockRequest('http://localhost/test')
      await logToFile({
        data: { message: 'hello' },
        filePath,
        level: 'INFO',
        options,
        precomputed: precomputedFor(request),
        request,
        store: { beforeTime: 0n }
      })

      const fileStat = await fs.stat(filePath)
      const dirStat = await fs.stat(path.dirname(filePath))
      expect(permBits(fileStat.mode)).toBe('600')
      expect(permBits(dirStat.mode)).toBe('700')
    } finally {
      await removeTempDir(dir)
    }
  })

  test('honors a configured logFileMode', async () => {
    const dir = await createTempDir()
    try {
      const filePath = path.join(dir, 'logs', 'custom-mode.log')
      const options: Options = { config: { logFileMode: 0o644 } }

      const request = createMockRequest('http://localhost/test')
      await logToFile({
        data: { message: 'hello' },
        filePath,
        level: 'INFO',
        options,
        precomputed: precomputedFor(request),
        request,
        store: { beforeTime: 0n }
      })

      const fileStat = await fs.stat(filePath)
      expect(permBits(fileStat.mode)).toBe('644')
    } finally {
      await removeTempDir(dir)
    }
  })

  test('coalesces same-tick writes into one file with all lines intact', async () => {
    const dir = await createTempDir()
    try {
      const filePath = path.join(dir, 'logs', 'batch.log')
      const options: Options = { config: {} }
      const total = 50

      const writes = Array.from({ length: total }, (_, i) => {
        const request = createMockRequest(`http://localhost/test${i}`)
        return logToFile({
          data: { message: `msg-${i}` },
          filePath,
          level: 'INFO',
          options,
          precomputed: precomputedFor(request),
          request,
          store: { beforeTime: 0n }
        })
      })

      await Promise.all(writes)

      const content = await fs.readFile(filePath, 'utf-8')
      const lines = content.split('\n').filter(line => line.length > 0)
      expect(lines.length).toBe(total)

      const seenIds = new Set<string>()
      for (const line of lines) {
        const match = line.match(MESSAGE_ID_REGEX)
        expect(match).not.toBeNull()
        if (match) {
          seenIds.add(match[1])
        }
      }
      expect(seenIds.size).toBe(total)
    } finally {
      await removeTempDir(dir)
    }
  })

  test('rotates on size and resumes writing into a fresh live file', async () => {
    const dir = await createTempDir()
    try {
      const filePath = path.join(dir, 'logs', 'reopen.log')
      const options: Options = {
        config: { logRotation: { maxSize: 100 } }
      }

      const firstRequest = createMockRequest('http://localhost/first')
      await logToFile({
        data: { message: 'x'.repeat(90) },
        filePath,
        level: 'INFO',
        options,
        precomputed: precomputedFor(firstRequest),
        request: firstRequest,
        store: { beforeTime: 0n }
      })

      const secondRequest = createMockRequest('http://localhost/second')
      await logToFile({
        data: { message: 'y' },
        filePath,
        level: 'INFO',
        options,
        precomputed: precomputedFor(secondRequest),
        request: secondRequest,
        store: { beforeTime: 0n }
      })

      const entries = await fs.readdir(path.join(dir, 'logs'))
      const rotated = entries.filter(name => name.startsWith('reopen.log.'))
      expect(rotated.length).toBe(1)

      const rotatedContent = await fs.readFile(
        path.join(dir, 'logs', rotated[0]),
        'utf-8'
      )
      expect(rotatedContent).toContain('x'.repeat(90))

      const liveContent = await fs.readFile(filePath, 'utf-8')
      expect(liveContent).toContain('/second - 0.00ms y')
      expect(liveContent).not.toContain('x'.repeat(90))
    } finally {
      await removeTempDir(dir)
    }
  })

  test('does not re-rotate immediately after the byte counter resets', async () => {
    const dir = await createTempDir()
    try {
      const filePath = path.join(dir, 'logs', 'no-leak.log')
      const options: Options = {
        config: { logRotation: { maxSize: 150 } }
      }

      const firstRequest = createMockRequest('http://localhost/first')
      await logToFile({
        data: { message: 'x'.repeat(120) },
        filePath,
        level: 'INFO',
        options,
        precomputed: precomputedFor(firstRequest),
        request: firstRequest,
        store: { beforeTime: 0n }
      })

      const secondRequest = createMockRequest('http://localhost/second')
      await logToFile({
        data: { message: 'a' },
        filePath,
        level: 'INFO',
        options,
        precomputed: precomputedFor(secondRequest),
        request: secondRequest,
        store: { beforeTime: 0n }
      })
      const thirdRequest = createMockRequest('http://localhost/third')
      await logToFile({
        data: { message: 'b' },
        filePath,
        level: 'INFO',
        options,
        precomputed: precomputedFor(thirdRequest),
        request: thirdRequest,
        store: { beforeTime: 0n }
      })

      const entries = await fs.readdir(path.join(dir, 'logs'))
      const rotated = entries.filter(name => name.startsWith('no-leak.log.'))
      expect(rotated.length).toBe(1)

      const liveContent = await fs.readFile(filePath, 'utf-8')
      const lines = liveContent.split('\n').filter(line => line.length > 0)
      expect(lines.length).toBe(2)
    } finally {
      await removeTempDir(dir)
    }
  })

  test('reopened file after rotation keeps the configured mode', async () => {
    const dir = await createTempDir()
    try {
      const filePath = path.join(dir, 'logs', 'mode-after-rotate.log')
      const options: Options = {
        config: { logRotation: { maxSize: 150 } }
      }

      const firstRequest = createMockRequest('http://localhost/first')
      await logToFile({
        data: { message: 'x'.repeat(160) },
        filePath,
        level: 'INFO',
        options,
        precomputed: precomputedFor(firstRequest),
        request: firstRequest,
        store: { beforeTime: 0n }
      })
      const secondRequest = createMockRequest('http://localhost/second')
      await logToFile({
        data: { message: 'hello' },
        filePath,
        level: 'INFO',
        options,
        precomputed: precomputedFor(secondRequest),
        request: secondRequest,
        store: { beforeTime: 0n }
      })

      const fileStat = await fs.stat(filePath)
      expect(permBits(fileStat.mode)).toBe('600')
    } finally {
      await removeTempDir(dir)
    }
  })

  test('invokes config.onError with sink "file" when the write fails, and swallows a throwing hook', async () => {
    const dir = await createTempDir()
    try {
      const blocker = path.join(dir, 'not-a-directory')
      await fs.writeFile(blocker, 'x')
      const filePath = path.join(blocker, 'nested', 'app.log')

      const onError = mock((_context: SinkErrorContext) => {
        throw new Error('hook boom')
      })
      const options: Options = { config: { onError } }
      const request = createMockRequest('http://localhost/test')

      await expect(
        logToFile({
          data: { message: 'hello' },
          filePath,
          level: 'INFO',
          options,
          precomputed: precomputedFor(request),
          request,
          store: { beforeTime: 0n }
        })
      ).rejects.toBeDefined()

      expect(onError).toHaveBeenCalledTimes(1)
      const [context] = onError.mock.calls[0] ?? [undefined]
      expect(context?.sink).toBe('file')
      expect(context?.error).toBeDefined()
    } finally {
      await removeTempDir(dir)
    }
  })

  test('reports repeated write failures on stderr at most once per interval', async () => {
    const dir = await createTempDir()
    const console = spyConsole(['error'])
    try {
      const blocker = path.join(dir, 'blocker')
      await fs.writeFile(blocker, 'x')
      const options: Options = { config: {} }
      const request = createMockRequest('http://localhost/test')

      const writeAndFail = async (): Promise<void> => {
        await expect(
          logToFile({
            data: { message: 'hello' },
            filePath: path.join(blocker, 'app.log'),
            level: 'INFO',
            options,
            precomputed: precomputedFor(request),
            request,
            store: { beforeTime: 0n }
          })
        ).rejects.toThrow()
      }

      await writeAndFail()
      await writeAndFail()
      await writeAndFail()

      expect(console.spies.error).toHaveBeenCalledTimes(1)
      expect(console.spies.error.mock.calls[0]?.[0]).toStartWith(
        '[logixlysia] failed to write to log file: '
      )
    } finally {
      console.restore()
      await removeTempDir(dir)
    }
  })

  test('creates the compressed archive with the configured logFileMode', async () => {
    const dir = await createTempDir()
    try {
      const filePath = path.join(dir, 'logs', 'archive-mode.log')
      const options: Options = {
        config: {
          logFileMode: 0o640,
          logRotation: { compress: true, compression: 'gzip', maxSize: 1 }
        }
      }

      const request = createMockRequest('http://localhost/test')
      await logToFile({
        data: { message: 'x'.repeat(50) },
        filePath,
        level: 'INFO',
        options,
        precomputed: precomputedFor(request),
        request,
        store: { beforeTime: 0n }
      })

      await flushAllFileSinks()
      const files = await fs.readdir(path.join(dir, 'logs'))
      const archives = files.filter(
        name => name.startsWith('archive-mode.log.') && name.endsWith('.gz')
      )
      expect(archives).toHaveLength(1)
      const { mode } = await fs.stat(path.join(dir, 'logs', archives[0]))
      expect(permBits(mode)).toBe('640')
    } finally {
      await removeTempDir(dir)
    }
  })
})
