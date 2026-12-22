import { expect, spyOn, test } from 'bun:test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  archivesSettled,
  queueArchive
} from '../../src/output/rotation-manager'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

// A directory of mode 0300 does this for a user who is not root.
test('retention that cannot list the directory is reported', async () => {
  const dir = await createTempDir()
  const denied = Object.assign(new Error('permission denied'), {
    code: 'EACCES'
  })
  const readdir = spyOn(fs, 'readdir').mockRejectedValue(denied)
  try {
    const live = path.join(dir, 'app.log')
    const rotated = `${live}.2026-01-02-03-04-05-123-1000`
    await fs.writeFile(rotated, 'line\n')
    const errors: unknown[] = []

    queueArchive(live, rotated, { maxFiles: 1 }, reason => {
      errors.push(reason)
    })
    await archivesSettled(live)

    expect(readdir).toHaveBeenCalled()
    expect(errors).toEqual([denied])
  } finally {
    readdir.mockRestore()
    await removeTempDir(dir)
  }
})
