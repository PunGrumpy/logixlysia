import { expect, test } from 'bun:test'
import { mkdir, readdir, readFile, symlink } from 'node:fs/promises'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { getFileSink } from '../../src/output/file-sink'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

test('a file reached directly and through a symlinked directory loses no line', async () => {
  const dir = await createTempDir()
  const real = path.join(dir, 'real')
  const link = path.join(dir, 'link')
  await mkdir(real)
  await symlink('real', link)
  const direct = path.join(real, 'app.log')
  const linked = path.join(link, 'app.log')
  try {
    await getFileSink(linked).write('one\n', {})
    await getFileSink(direct).write('two\n', {
      logRotation: { compress: true, maxSize: 1 }
    })
    await getFileSink(direct).flush()
    // Resolves, so the caller is told the line is in the file.
    await getFileSink(linked).write('three\n', {})

    const names = await readdir(real)
    const texts = await Promise.all(
      names.map(async name => {
        const bytes = await readFile(path.join(real, name))
        return (name.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString()
      })
    )
    expect(texts.join('').split('\n').filter(Boolean).toSorted()).toEqual([
      'one',
      'three',
      'two'
    ])
  } finally {
    await getFileSink(direct).close()
    await getFileSink(linked).close()
    await removeTempDir(dir)
  }
})
