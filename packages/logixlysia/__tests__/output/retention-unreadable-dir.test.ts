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

test('retention reports a file it cannot inspect and still prunes the others', async () => {
  const dir = await createTempDir()
  const live = path.join(dir, 'app.log')
  const names = [1000, 2000, 3000, 4000].map(
    order => `${live}.2026-01-02-03-04-05-123-${order}`
  )
  await Promise.all(names.map(name => fs.writeFile(name, 'line\n')))
  const [oldest = ''] = names
  const newest = names.at(-1) ?? ''
  const broken = Object.assign(new Error('i/o error'), { code: 'EIO' })
  const realStat = fs.stat
  const stat = spyOn(fs, 'stat').mockImplementation(((name: string) =>
    name === oldest ? Promise.reject(broken) : realStat(name)) as never)
  try {
    const errors: unknown[] = []
    await queueArchive(live, newest, { maxFiles: 1 }, reason => {
      errors.push(reason)
    })

    expect(errors).toEqual([broken])
    const left = await fs.readdir(dir)
    expect(left.map(name => path.join(dir, name)).toSorted()).toEqual([
      oldest,
      newest
    ])
  } finally {
    stat.mockRestore()
    await removeTempDir(dir)
  }
})

test('a file that is gone before retention looks at it is no failure', async () => {
  const dir = await createTempDir()
  const live = path.join(dir, 'app.log')
  const rotated = `${live}.2026-01-02-03-04-05-123-1000`
  await fs.symlink('nowhere', rotated)
  try {
    const errors: unknown[] = []
    await queueArchive(live, '', { maxFiles: 1 }, reason => {
      errors.push(reason)
    })
    expect(errors).toEqual([])
  } finally {
    await removeTempDir(dir)
  }
})
