import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { LogRotationConfig, SinkErrorContext } from '../../src/interfaces'
import { logToFile } from '../../src/output/file'
import { flushAllFileSinks } from '../../src/output/file-sink'
import { precomputedFor } from '../_helpers/precomputed'
import { createMockRequest } from '../_helpers/request'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

describe('rotation errors', () => {
  let dir: string
  let filePath: string
  let reports: SinkErrorContext[]

  beforeEach(async () => {
    dir = await createTempDir()
    filePath = path.join(dir, 'app.log')
    reports = []
  })

  afterEach(async () => {
    await removeTempDir(dir)
  })

  // With maxSize 1 each line is rotated away as soon as it is written.
  const writeAndRotate = async (
    message: string,
    logRotation: LogRotationConfig
  ): Promise<void> => {
    const request = createMockRequest('http://localhost/test')
    await logToFile({
      data: { message },
      filePath,
      level: 'INFO',
      options: {
        config: {
          logRotation: { ...logRotation, maxSize: 1 },
          onError: context => {
            reports.push(context)
          }
        }
      },
      precomputed: precomputedFor(request),
      request,
      store: { beforeTime: 0n }
    })
    await flushAllFileSinks()
  }

  const rotatedMessages = async (): Promise<string[]> => {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    const contents = await Promise.all(
      entries
        .filter(entry => entry.isFile())
        .map(entry => fs.readFile(path.join(dir, entry.name), 'utf-8'))
    )
    return contents
      .map(content => content.trimEnd().split(' ').at(-1) ?? '')
      .toSorted()
  }

  test('reports a rotated log it cannot delete and keeps rotating', async () => {
    // Retention takes this for the oldest rotated log, and removing a
    // directory as a file fails for every user, root included.
    const undeletable = `${filePath}.2020-01-01-00-00-00-000`
    await fs.mkdir(undeletable)
    await fs.utimes(undeletable, 0, 0)

    await writeAndRotate('first', { maxFiles: 1 })

    expect(reports).toHaveLength(1)
    expect(reports[0].sink).toBe('rotation')
    expect(reports[0].error).toMatchObject({ path: undeletable })
    expect(await rotatedMessages()).toEqual(['first'])

    await writeAndRotate('second', { maxFiles: 1 })

    expect(await rotatedMessages()).toEqual(['second'])
  })

  test('reports a failed archive step and keeps rotating', async () => {
    await writeAndRotate('first', { maxFiles: 0 })

    expect(reports).toHaveLength(1)
    expect(reports[0].sink).toBe('rotation')
    expect(reports[0].error).toBeInstanceOf(Error)
    expect(await rotatedMessages()).toEqual(['first'])

    await writeAndRotate('second', { maxFiles: 1 })

    expect(reports).toHaveLength(1)
    expect(await rotatedMessages()).toEqual(['second'])
  })
})
