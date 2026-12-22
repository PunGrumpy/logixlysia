import { expect, spyOn, test } from 'bun:test'
import { open } from 'node:fs/promises'
import path from 'node:path'
import { getFileSink } from '../../src/output/file-sink'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

test('a file that opens but cannot be inspected is closed again', async () => {
  const dir = await createTempDir()
  const filePath = path.join(dir, 'app.log')
  const probe = await open(path.join(dir, 'probe'), 'w')
  const prototype = Object.getPrototypeOf(probe)
  await probe.close()
  const stat = spyOn(prototype, 'stat').mockRejectedValue(new Error('EIO'))
  const close = spyOn(prototype, 'close')
  try {
    await expect(getFileSink(filePath).write('one\n', {})).rejects.toThrow(
      'EIO'
    )
    expect(stat).toHaveBeenCalled()
    expect(close).toHaveBeenCalledTimes(stat.mock.calls.length)
  } finally {
    stat.mockRestore()
    close.mockRestore()
    await getFileSink(filePath).close()
    await removeTempDir(dir)
  }
})
