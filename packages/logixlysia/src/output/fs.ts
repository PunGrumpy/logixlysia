import { promises as fs } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'

export const ensureDir = async (
  dirPath: string,
  mode = 0o700
): Promise<void> => {
  await fs.mkdir(dirPath, { mode, recursive: true })
}

/**
 * Writes all of `buffer`. A disk that fills up takes what fits and reports it
 * as a short write, so only the write for the rest shows the failure.
 */
export const writeWhole = async (
  handle: FileHandle,
  buffer: Uint8Array,
  onWrite?: (bytes: number, end: number) => void,
  offset = 0
): Promise<void> => {
  if (offset >= buffer.length) {
    return
  }
  const { bytesWritten } = await handle.write(
    buffer,
    offset,
    buffer.length - offset
  )
  if (bytesWritten === 0) {
    throw new Error('logixlysia: the log file accepted no bytes')
  }
  const end = offset + bytesWritten
  onWrite?.(bytesWritten, end)
  await writeWhole(handle, buffer, onWrite, end)
}
