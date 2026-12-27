import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

// macOS links /var to /private/var, and the sink names the real path.
export const createTempDir = async (prefix = 'logixlysia-'): Promise<string> =>
  await realpath(await mkdtemp(path.join(tmpdir(), prefix)))

export const removeTempDir = async (dir: string): Promise<void> => {
  await rm(dir, { force: true, recursive: true })
}
