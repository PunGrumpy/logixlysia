import { expect, test } from 'bun:test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { compressFile } from '../../src/output/rotation-manager'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

// A network disk reports the write it could not keep when the file is closed.
test('an archive that fails to close does not replace the rotated file', async () => {
  const dir = await createTempDir()
  const rotated = path.join(dir, 'app.log.1')
  const realOpen = fs.open
  const reported: unknown[] = []
  try {
    await fs.writeFile(rotated, 'line\n')
    fs.open = (async (file: string, ...rest: [string, number]) => {
      const handle = await realOpen(file, ...rest)
      if (file.endsWith('.gz')) {
        const realClose = handle.close.bind(handle)
        handle.close = async () => {
          await realClose()
          throw new Error('EIO')
        }
      }
      return handle
    }) as typeof fs.open
    await compressFile(rotated, error => reported.push(error))
  } finally {
    fs.open = realOpen
  }
  const names = await fs.readdir(dir)
  await removeTempDir(dir)
  expect(names).toEqual(['app.log.1'])
  expect(reported.map(String)).toEqual(['Error: EIO'])
})
