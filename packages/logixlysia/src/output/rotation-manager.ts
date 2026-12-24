import type { Stats } from 'node:fs'
import { promises as fs } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import { createRequire } from 'node:module'
import type * as Streams from 'node:stream/promises'
import type * as Zlib from 'node:zlib'
import type { LogRotationConfig } from '../interfaces'
import { describeFailure, printFailure } from '../utils/report'
import {
  getRotatedFiles,
  ifThere,
  parseRetention,
  parseSize
} from '../utils/rotation'
import { writeWhole } from './fs'
import { createKeyedMutex } from './keyed-mutex'

// Required on first use because only a rotation that compresses needs them.
// A dynamic import() would do, but the bundler then links its runtime chunk
// into every entry, the dependency-free `logixlysia/errors` included. A
// CommonJS bundle leaves import.meta.url undefined, so createRequire throws
// here, where compressFile reports it, and not when the package is imported.
const gzipFile = async (
  sourcePath: string,
  archivePath: string,
  fileMode: number
): Promise<void> => {
  const requireBuiltin = createRequire(import.meta.url)
  const { pipeline } = requireBuiltin('node:stream/promises') as typeof Streams
  const { createGzip } = requireBuiltin('node:zlib') as typeof Zlib

  const source = await fs.open(sourcePath, 'r')
  let target: FileHandle | undefined
  let archived = false
  let writeError: unknown
  try {
    const file = await fs.open(archivePath, 'w', fileMode)
    target = file
    // Not file.createWriteStream(): on Bun 1.3 it drops the rest of a last
    // write the disk cut short, and the cut archive would replace the log.
    await pipeline(
      source.createReadStream(),
      createGzip(),
      async (chunks: AsyncIterable<Buffer>) => {
        for await (const chunk of chunks) {
          try {
            await writeWhole(file, chunk)
          } catch (error) {
            writeError = error
            throw error
          }
        }
      }
    )
    // Closed here because a network disk may report a lost write only now.
    await file.close()
    archived = true
  } catch (error) {
    // Bun 1.3 rejects with the AbortError that stopped the other streams.
    throw writeError ?? error
  } finally {
    // The streams close their handles once the pipeline settles, and closing
    // a closed handle does nothing. A stream that was never built, or that
    // does not own its handle, leaves it to this.
    await Promise.allSettled([source.close(), target?.close()])
    if (target !== undefined && !archived) {
      // Best effort: the failure being thrown is the one worth reporting.
      await Promise.allSettled([fs.rm(archivePath, { force: true })])
    }
  }
}

/** Held for a live log path while a file rotated from it is archived. */
const archiveLock = createKeyedMutex()

type RotationErrorReporter = (error: unknown) => void

const printRotationError: RotationErrorReporter = error =>
  printFailure(`[logixlysia] log rotation failed: ${describeFailure(error)}`)

export const reportRotationError = (
  error: unknown,
  onError = printRotationError
): void => {
  try {
    onError(error)
  } catch {
    // A reporter that throws must not stop the archive queue behind it.
    printRotationError(error)
  }
}

export const getRotatedFileName = (filePath: string, date: Date): string => {
  // toISOString() writes UTC, so the local time is shifted there first.
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  const stamp = local.toISOString().slice(0, -1).replaceAll(/[.:T]/gu, '-')
  return `${filePath}.${stamp}`
}

export const rotateFile = async (filePath: string): Promise<string> => {
  const stat = await ifThere(fs.stat(filePath))
  if (!stat?.size) {
    return ''
  }

  const baseRotated = getRotatedFileName(filePath, new Date())
  const rotated = `${baseRotated}-${process.hrtime.bigint()}`
  await fs.rename(filePath, rotated)
  return rotated
}

export const compressFile = async (
  filePath: string,
  onError?: RotationErrorReporter,
  fileMode = 0o600
): Promise<void> => {
  try {
    const source = await ifThere(fs.stat(filePath))
    if (!source) {
      return
    }

    const archivePath = `${filePath}.gz`
    await gzipFile(filePath, archivePath, fileMode)
    // Retention ranks rotated files by mtime, so the archive keeps the time
    // of its last line, not the time its compression finished.
    await fs.utimes(archivePath, source.atime, source.mtime)
    await fs.rm(filePath, { force: true })
  } catch (error) {
    reportRotationError(error, onError)
  }
}

export const shouldRotate = async (
  filePath: string,
  config: LogRotationConfig
): Promise<boolean> => {
  if (config.maxSize === undefined) {
    return false
  }
  const maxSize = parseSize(config.maxSize)
  try {
    const { size } = await fs.stat(filePath)
    return size > maxSize
  } catch {
    return false
  }
}

interface FileStat {
  path: string
  stat: Stats
}

const ROTATION_ORDER_REGEX =
  /\.\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}-\d{3}-(?<order>\d+)(?:\.gz)?$/u

/** The suffix `rotateFile` appends, or -1 for a name without one. */
const rotationOrder = (filePath: string): bigint =>
  BigInt(ROTATION_ORDER_REGEX.exec(filePath)?.groups?.order ?? -1)

// Files rotated within one clock tick share an mtime, and an archive has a copy
// that Bun cuts and Node rounds to a whole millisecond. So within one, the
// hrtime suffix rotateFile appends decides. Its digits vary in length, so it is
// compared as a number, never as text.
const newestFirst = (a: FileStat, b: FileStat): number => {
  const byMtime = b.stat.mtimeMs - a.stat.mtimeMs
  const byOrder = rotationOrder(b.path) - rotationOrder(a.path)
  if (Math.abs(byMtime) >= 1 || byOrder === 0n) {
    return byMtime
  }
  return byOrder > 0n ? 1 : -1
}

/** What `work` gives for each path. A failure is reported and left out. */
const forEachPath = async <T>(
  paths: string[],
  work: (path: string) => Promise<T>,
  onError?: RotationErrorReporter
): Promise<T[]> => {
  const results = await Promise.allSettled(paths.map(work))
  return results.flatMap(result => {
    if (result.status === 'fulfilled') {
      return [result.value]
    }
    reportRotationError(result.reason, onError)
    return []
  })
}

const cleanupRotated = async (
  filePath: string,
  justRotated: string,
  retention: ReturnType<typeof parseRetention>,
  onError?: RotationErrorReporter
): Promise<void> => {
  const found = new Set(await getRotatedFiles(filePath))
  // An archive beside its own source is what a kill during compression leaves.
  // The source has every line, so it is the one counted, and both go together.
  const rotated = [...found].filter(
    p => !(p.endsWith('.gz') && found.has(p.slice(0, -'.gz'.length)))
  )

  const files = await forEachPath(
    rotated,
    async p => ({ path: p, stat: await ifThere(fs.stat(p)) }),
    onError
  )
  // Another process may have deleted one since the directory was read.
  const stats = files.filter(
    (file): file is FileStat => file.stat !== undefined
  )

  let toDelete: FileStat[]
  if (retention.type === 'count') {
    // The file just rotated is the newest whatever its mtime says: after the
    // clock is set back, older archives are dated later than it.
    const isNewest = ({ path }: FileStat): boolean =>
      rotationOrder(justRotated) >= 0 &&
      [justRotated, `${justRotated}.gz`].includes(path)
    const others = stats.filter(file => !isNewest(file))
    toDelete = others
      .toSorted(newestFirst)
      .slice(retention.value - (stats.length - others.length))
  } else {
    const now = Date.now()
    toDelete = stats.filter(({ stat }) => now - stat.mtimeMs > retention.value)
  }

  // Compression of the file just rotated is over, so an archive beside it is
  // one that failed late. Any other may belong to a process still writing it.
  const paths = toDelete.flatMap(({ path }) =>
    found.has(`${path}.gz`) ? [`${path}.gz`, path] : [path]
  )
  if (found.has(justRotated) && found.has(`${justRotated}.gz`)) {
    paths.push(`${justRotated}.gz`)
  }
  await forEachPath(paths, p => fs.rm(p, { force: true }), onError)
}

/**
 * Compresses and prunes a file `rotateFile` just renamed. Archives of one log
 * path run one at a time, in rotation order. Never rejects.
 */
export const queueArchive = async (
  filePath: string,
  rotated: string,
  config: LogRotationConfig,
  onError?: RotationErrorReporter,
  fileMode?: number
): Promise<void> => {
  const release = await archiveLock.acquire(filePath)
  try {
    if (config.compress === true && (config.compression ?? 'gzip') === 'gzip') {
      await compressFile(rotated, onError, fileMode)
    }
    if (config.maxFiles !== undefined) {
      const retention = parseRetention(config.maxFiles)
      await cleanupRotated(filePath, rotated, retention, onError)
    }
  } catch (error) {
    reportRotationError(error, onError)
  } finally {
    release()
  }
}

export const archivesSettled = async (filePath: string): Promise<void> => {
  const release = await archiveLock.acquire(filePath)
  release()
}

export const performRotation = async (
  filePath: string,
  config: LogRotationConfig,
  onError?: RotationErrorReporter,
  fileMode?: number
): Promise<void> => {
  const rotated = await rotateFile(filePath)
  if (rotated) {
    await queueArchive(filePath, rotated, config, onError, fileMode)
  }
}
