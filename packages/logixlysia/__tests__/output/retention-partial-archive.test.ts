import { expect, test } from 'bun:test'
import { readdir, readFile, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import {
  archivesSettled,
  queueArchive
} from '../../src/output/rotation-manager'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

// What a process killed while it compressed leaves: the whole rotated file,
// and beside it a cut archive with a later mtime.
test('count retention keeps the rotated file and not the partial archive beside it', async () => {
  const dir = await createTempDir()
  try {
    const live = path.join(dir, 'app.log')
    const interrupted = `${live}.2026-01-02-03-04-05-123-1000`
    const next = `${live}.2026-01-02-03-05-05-123-2000`
    await writeFile(interrupted, 'keep me\n')
    await writeFile(`${interrupted}.gz`, gzipSync('keep me\n').subarray(0, 12))
    await writeFile(next, 'next\n')
    await utimes(interrupted, 1000, 1000)
    await utimes(`${interrupted}.gz`, 1001, 1001)
    await utimes(next, 1060, 1060)

    queueArchive(live, next, { compress: true, maxFiles: 2 })
    await archivesSettled(live)

    const names = await readdir(dir)
    expect(names).toContain(path.basename(interrupted))
    expect(await readFile(interrupted, 'utf-8')).toBe('keep me\n')
  } finally {
    await removeTempDir(dir)
  }
})
