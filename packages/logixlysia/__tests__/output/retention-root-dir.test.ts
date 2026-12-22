import { expect, spyOn, test } from 'bun:test'
import { promises as fs } from 'node:fs'
import { getRotatedFiles } from '../../src/utils/rotation'

// Retention finds the file it just rotated by comparing paths, so a path
// listed for a log in the root directory must be the path it was renamed to.
test('lists the archives of a log in the root directory under their own path', async () => {
  const name = 'app.log.2026-01-02-03-04-05-123-1000'
  const readdir = spyOn(fs, 'readdir').mockResolvedValue([name] as never)
  try {
    expect(await getRotatedFiles('/app.log')).toEqual([`/${name}`])
  } finally {
    readdir.mockRestore()
  }
})
