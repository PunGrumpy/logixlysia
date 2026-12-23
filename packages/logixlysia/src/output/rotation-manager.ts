import type { Stats } from 'node:fs'
import { promises as fs } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import { createRequire } from 'node:module'
import type { pipeline as Pipeline } from 'node:stream/promises'
import type { createGzip as CreateGzip } from 'node:zlib'
import type { LogRotationConfig } from '../interfaces'
import { describeFailure, printFailure } from '../utils/report'
import {
  getRotatedFiles,
  ifThere,
  parseRetention,
  parseSize,
  shouldRotateBySize
} from '../utils/rotation'
import { settle } from '../utils/settle'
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
  const { pipeline } = requireBuiltin('node:stream/promises') as {
    pipeline: typeof Pipeline
  }
  const { createGzip } = requireBuiltin('node:zlib') as {
    createGzip: typeof CreateGzip
  }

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

const DEFAULT_FILE_MODE = 0o600

const compressionLock = createKeyedMutex()

const GZ_SUFFIX_REGEX = /\.gz$/u

interface ArchiveQueue {
  tail: Promise<void>
  /** Rotated files queued for compression and not yet compressed. */
  waiting: Set<string>
}

// Keyed by the live log path rather than held by a sink, because a closed
// sink is replaced by a new one for the same path while its archives run.
const archiveQueues = new Map<string, ArchiveQueue>()

export type RotationErrorReporter = (error: unknown) => void

const reportRotationError = (
  message: string,
  error: unknown,
  onError?: RotationErrorReporter
): void => {
  if (onError) {
    try {
      onError(error)
      return
    } catch {
      // A reporter that throws must not stop the archive queue behind it.
    }
  }
  printFailure(`${message} ${describeFailure(error)}`)
}

const pad2 = (value: number): string => String(value).padStart(2, '0')

export const getRotatedFileName = (filePath: string, date: Date): string => {
  const yyyy = date.getFullYear()
  const mm = pad2(date.getMonth() + 1)
  const dd = pad2(date.getDate())
  const HH = pad2(date.getHours())
  const MM = pad2(date.getMinutes())
  const ss = pad2(date.getSeconds())
  const SSS = String(date.getMilliseconds()).padStart(3, '0')
  return `${filePath}.${yyyy}-${mm}-${dd}-${HH}-${MM}-${ss}-${SSS}`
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
  fileMode = DEFAULT_FILE_MODE
): Promise<void> => {
  const release = await compressionLock.acquire(filePath)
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
    reportRotationError(
      `[logixlysia] Failed to compress file ${filePath}:`,
      error,
      onError
    )
  } finally {
    release()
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
  return await shouldRotateBySize(filePath, maxSize)
}

interface FileStat {
  path: string
  stat: Stats
}

const ROTATION_ORDER_REGEX =
  /\.\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}-\d{3}-(?<order>\d+)(?:\.gz)?$/u

const rotationOrder = (filePath: string): bigint | undefined => {
  const match = ROTATION_ORDER_REGEX.exec(filePath)
  const order = match?.groups?.order
  return order === undefined ? undefined : BigInt(order)
}

// Files rotated within one clock tick share an mtime, and an archive has a copy
// that Bun cuts and Node rounds to a whole millisecond. So within one, the
// hrtime suffix rotateFile appends decides. Its digits vary in length, so it is
// compared as a number, never as text.
const newestFirst = (a: FileStat, b: FileStat): number => {
  const byMtime = b.stat.mtimeMs - a.stat.mtimeMs
  if (Math.abs(byMtime) >= 1) {
    return byMtime
  }
  const orderA = rotationOrder(a.path)
  const orderB = rotationOrder(b.path)
  if (orderA === orderB) {
    return byMtime
  }
  if (orderA === undefined) {
    return 1
  }
  if (orderB === undefined) {
    return -1
  }
  return orderA < orderB ? 1 : -1
}

const isFulfilled = <T>(
  result: PromiseSettledResult<T>
): result is PromiseFulfilledResult<T> => result.status === 'fulfilled'

const cleanupRotated = async (
  filePath: string,
  justRotated: string,
  retention: { type: 'count' | 'time'; value: number },
  onError?: RotationErrorReporter,
  waiting: ReadonlySet<string> = new Set()
): Promise<void> => {
  // A file still waiting for compression is neither counted nor deleted; the
  // task that compresses it runs this cleanup again afterwards.
  const found = new Set(await getRotatedFiles(filePath))
  // An archive beside its own source is what a kill during compression leaves.
  // The source has every line, so it is the one counted, and both go together.
  const rotated = [...found].filter(p => {
    const source = p.replace(GZ_SUFFIX_REGEX, '')
    return !waiting.has(source) && (source === p || !found.has(source))
  })

  const statsResults = await Promise.allSettled(
    rotated.map(async p => ({ path: p, stat: await fs.stat(p) }))
  )

  const stats = statsResults.filter(isFulfilled<FileStat>).map(r => r.value)

  let toDelete: FileStat[]
  if (retention.type === 'count') {
    // The file just rotated is the newest whatever its mtime says: after the
    // clock is set back, older archives are dated later than it.
    const newest =
      rotationOrder(justRotated) === undefined
        ? undefined
        : (stats.find(({ path }) => path === justRotated) ??
          stats.find(({ path }) => path === `${justRotated}.gz`))
    const others = stats.filter(file => file !== newest)
    others.sort(newestFirst)
    toDelete = others.slice(retention.value - (newest === undefined ? 0 : 1))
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
  const deleteResults = await Promise.allSettled(
    paths.map(p => fs.rm(p, { force: true }))
  )

  for (const [idx, result] of deleteResults.entries()) {
    if (result.status === 'rejected') {
      reportRotationError(
        `[logixlysia] Failed to delete rotated log ${paths[idx]}:`,
        result.reason,
        onError
      )
    }
  }
}

const archiveRotated = async (
  filePath: string,
  rotated: string,
  config: LogRotationConfig,
  waiting: Set<string>,
  onError: RotationErrorReporter | undefined,
  fileMode: number
): Promise<void> => {
  if (config.compress === true && (config.compression ?? 'gzip') === 'gzip') {
    await compressFile(rotated, onError, fileMode)
  }
  waiting.delete(rotated)
  if (config.maxFiles !== undefined) {
    const retention = parseRetention(config.maxFiles)
    await cleanupRotated(filePath, rotated, retention, onError, waiting)
  }
}

/**
 * Compresses and prunes a file `rotateFile` just renamed, in the background.
 * Archives of one log path run one at a time, in rotation order;
 * `archivesSettled` waits for them.
 */
export const queueArchive = (
  filePath: string,
  rotated: string,
  config: LogRotationConfig,
  onError?: RotationErrorReporter,
  fileMode = DEFAULT_FILE_MODE
): void => {
  const queue = archiveQueues.get(filePath) ?? {
    tail: Promise.resolve(),
    waiting: new Set<string>()
  }
  archiveQueues.set(filePath, queue)
  queue.waiting.add(rotated)
  const prior = queue.tail
  queue.tail = (async () => {
    await settle(prior)
    try {
      await archiveRotated(
        filePath,
        rotated,
        config,
        queue.waiting,
        onError,
        fileMode
      )
    } catch (error) {
      reportRotationError(
        `[logixlysia] Failed to archive rotated log ${filePath}:`,
        error,
        onError
      )
    }
    // Every queued file stays in waiting until its own task runs, so an
    // empty set means no task is chained behind this one.
    if (queue.waiting.size === 0) {
      archiveQueues.delete(filePath)
    }
  })()
}

export const archivesSettled = (filePath: string): Promise<void> =>
  archiveQueues.get(filePath)?.tail ?? Promise.resolve()

export const performRotation = async (
  filePath: string,
  config: LogRotationConfig,
  onError?: RotationErrorReporter,
  fileMode = DEFAULT_FILE_MODE
): Promise<void> => {
  const rotated = await rotateFile(filePath)
  if (!rotated) {
    return
  }
  queueArchive(filePath, rotated, config, onError, fileMode)
  await archivesSettled(filePath)
}
