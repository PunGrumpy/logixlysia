import { expect, spyOn, test } from 'bun:test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { getFileSink } from '../../src/output/file-sink'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

// Only ENOENT says that the file is gone and there is nothing left to do.
test.each([
  ['live', 'EIO', 1],
  ['live', 'ENOENT', 0],
  ['rotated', 'EIO', 1],
  ['rotated', 'ENOENT', 0]
])(
  'a rotation whose stat of the %s file fails with %s reports %i failures',
  async (which, code, times) => {
    const dir = await createTempDir()
    const live = path.join(dir, 'app.log')
    const failure = Object.assign(new Error('stat failed'), { code })
    const realStat = fs.stat
    const stat = spyOn(fs, 'stat').mockImplementation((async (file: string) => {
      if ((file === live) === (which === 'live')) {
        throw failure
      }
      return await realStat(file)
    }) as typeof fs.stat)
    const reported: unknown[] = []
    try {
      const sink = getFileSink(live)
      await sink.write('line\n', {
        logRotation: { compress: true, maxSize: 1 },
        onRotationError: error => reported.push(error)
      })
      await sink.close()

      expect(reported).toEqual(Array.from({ length: times }, () => failure))
      const [name = '', ...others] = await fs.readdir(dir)
      expect(others).toEqual([])
      expect(await fs.readFile(path.join(dir, name), 'utf-8')).toBe('line\n')
    } finally {
      stat.mockRestore()
      await removeTempDir(dir)
    }
  }
)
