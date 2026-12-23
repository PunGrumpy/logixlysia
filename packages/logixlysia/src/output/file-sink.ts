import { promises as fs, readlinkSync } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import path from 'node:path'
import type { LogRotationConfig } from '../interfaces'
import { failedWith, parseInterval, parseSize } from '../utils/rotation'
import { settle } from '../utils/settle'
import { writeWhole } from './fs'
import {
  queueArchive,
  reportRotationError,
  rotateFile
} from './rotation-manager'

/**
 * The live file's creation time when the filesystem reports one. Some
 * filesystems report 0 or no birthtime; then `now` is used, so the interval
 * clock restarts at open and rotation can run late by the file's age.
 */
export const resolveOpenedAt = (
  birthtimeMs: number | undefined,
  now: number
): number => (birthtimeMs && birthtimeMs > 0 ? birthtimeMs : now)

export interface FileSinkOptions {
  logDirMode?: number
  logFileMode?: number
  logRotation?: LogRotationConfig
  onRotationError?: (error: unknown) => void
}

/**
 * Lines that wait for the disk, as the bytes it will take. The text of a line
 * would otherwise outlive a collection for each slow write.
 */
interface Block {
  /** Room for one newline, and then the lines. */
  bytes: Buffer
  /** Where each line ends in `bytes`. */
  ends: number[]
  written: PromiseWithResolvers<void>[]
}

const MAX_WRITE_BYTES = 1024 * 1024

const NEWLINE = 10

/**
 * Whether the file stops inside a line, as a crash or a full disk leaves it.
 * `undefined` for a file that this process may write and not read.
 */
const endsInsideLine = async (
  filePath: string,
  size: number
): Promise<boolean | undefined> => {
  if (size === 0) {
    return false
  }
  let handle: FileHandle | undefined
  try {
    // Its own handle: the sink's is open for appending and cannot read.
    handle = await fs.open(filePath, 'r')
    const last = Buffer.alloc(1)
    const { bytesRead } = await handle.read(last, 0, 1, size - 1)
    return bytesRead === 1 && last[0] !== NEWLINE
  } catch (error) {
    // Any other failure may hide a half line, and an empty line in the file
    // costs less than joining the next line to it.
    return failedWith(error, 'EACCES') ? undefined : true
  } finally {
    await settle(handle?.close())
  }
}

/**
 * `name` with its links followed, also to what is not there yet. Links can form
 * a loop, so it stops after 40 of them, as Linux does.
 */
const realPath = (name: string, hops = 40): string => {
  const parent = path.dirname(name)
  if (parent === name || hops === 0) {
    return name
  }
  const dir = realPath(parent, hops)
  const file = path.join(dir, path.basename(name))
  try {
    const target = readlinkSync(file)
    // Joined as text, because a `..` after a link leads out of its target.
    const next = path.isAbsolute(target) ? target : `${dir}/${target}`
    return realPath(next, hops - 1)
  } catch {
    return file
  }
}

const sinks = new Map<string, FileSink>()

export class FileSink {
  filePath: string
  /** Another configured path leads to the same file. */
  shared = false
  private handle: FileHandle | null = null
  private bytesWritten = 0
  private openedAt = 0
  private rotationFailed = false
  /** The file stops inside a line, so the next write starts a new one. */
  private midLine = false
  private latestOptions: FileSinkOptions = {}
  /** Takes the next lines, until the write before it has ended. */
  private block: Block | null = null
  /** Two take turns: one fills while the other is written. */
  private readonly spares: Buffer[] = []
  // Serializes writes per path: every block, and the rename of a rotation
  // it triggers, is chained onto this so at most one holder of the file
  // handle is doing I/O at a time. Compression and retention of the renamed
  // file run off this chain, as `archive`.
  private flushChain: Promise<void> = Promise.resolve()
  private archive: Promise<void> = Promise.resolve()

  constructor(filePath: string) {
    this.filePath = filePath
  }

  /** Resolves after `line` has been written to the file. */
  write(line: string, options: FileSinkOptions): Promise<void> {
    // Always use the latest call's options, in case config differs between
    // calls to the same path (e.g. in tests).
    this.latestOptions = options

    // UTF-8 takes at most three bytes for each unit of a string. Bun 1.3 counts
    // too few in Buffer.byteLength() for a text with half a surrogate pair.
    const block = this.blockFor(line.length * 3)
    const start = block.ends.at(-1) ?? 1
    block.ends.push(start + block.bytes.write(line, start))
    const written: PromiseWithResolvers<void> = Promise.withResolvers()
    block.written.push(written)
    return written.promise
  }

  /** The open block, or a new one when `size` more bytes may not fit in it. */
  private blockFor(size: number): Block {
    if (
      this.block &&
      (this.block.ends.at(-1) ?? 1) + size <= this.block.bytes.length
    ) {
      return this.block
    }
    const bytes =
      size < MAX_WRITE_BYTES
        ? (this.spares.pop() ?? Buffer.allocUnsafe(MAX_WRITE_BYTES))
        : Buffer.allocUnsafe(size + 1)
    this.block = { bytes, ends: [], written: [] }
    this.flushChain = this.flushAfter(this.flushChain, this.block)
    return this.block
  }

  private async flushAfter(prior: Promise<void>, block: Block): Promise<void> {
    await settle(prior)
    // Lines that arrived while the previous block was being written joined
    // this one; close it now so later lines start the next block.
    if (this.block === block) {
      this.block = null
    }
    await this.flushInParts(block)
    if (block.bytes.length === MAX_WRITE_BYTES && this.spares.length < 2) {
      this.spares.push(block.bytes)
    }
  }

  // A block holds what was logged while the previous write was in flight.
  // Writing it in parts keeps the size check after each write rotating where
  // one write per line would.
  private async flushInParts(block: Block, start = 0): Promise<void> {
    // The size of a file this process continues is known only once it is
    // open. If opening fails, flushPart opens again and rejects the lines.
    await settle(this.ensureOpen(this.latestOptions))
    const end = this.endOfNextWrite(block.ends, start)
    await this.flushPart(block, start, end)
    if (end < block.ends.length) {
      await this.flushInParts(block, end)
    }
  }

  // Ends a write at the line that carries the file past maxSize.
  private endOfNextWrite(ends: number[], start: number): number {
    const { maxSize } = this.latestOptions.logRotation ?? {}
    if (maxSize === undefined) {
      return ends.length
    }
    const room = parseSize(maxSize) - this.bytesWritten - Number(this.midLine)
    const last = (ends[start - 1] ?? 1) + room
    let end = start + 1
    while (end < ends.length && (ends[end - 1] ?? 0) <= last) {
      end += 1
    }
    return end
  }

  private async flushPart(
    { bytes, ends, written }: Block,
    start: number,
    end: number
  ): Promise<void> {
    const options = this.latestOptions
    let from = ends[start - 1] ?? 1
    let taken = from

    try {
      await this.ensureOpen(options)
      await this.maybeRotate(options, 'interval')
      if (this.midLine) {
        // Something cut this file short, so past maxSize it may take no more.
        await this.maybeRotate(options, 'size')
      }
      await this.ensureOpen(options)
      const handle = this.handle as FileHandle
      if (this.midLine) {
        // The lines before this one have left, so their last byte is free.
        from -= 1
        bytes[from] = NEWLINE
      }
      const part = bytes.subarray(from, ends[end - 1])
      await writeWhole(handle, part, (count, at) => {
        this.bytesWritten += count
        taken = from + at
        this.midLine = part[at - 1] !== NEWLINE
      })
      this.midLine = false
    } catch (error) {
      // A full disk takes what fits first, so the lines that are whole in the
      // file are not lost.
      for (let index = start; index < end; index += 1) {
        if ((ends[index] ?? 0) > taken) {
          written[index]?.reject(error)
        }
      }
    }

    // After a failed write too. A file that was cut short past maxSize takes no
    // more lines, so waiting for a write that works would never rotate it.
    await this.maybeRotate(options, 'size')

    // Does nothing to the lines that a failed write has settled.
    for (let index = start; index < end; index += 1) {
      written[index]?.resolve()
    }
  }

  private async ensureOpen(options: FileSinkOptions): Promise<void> {
    if (this.handle) {
      return
    }

    const { logDirMode: mode = 0o700, logFileMode = 0o600 } = options
    await fs.mkdir(path.dirname(this.livePath()), { mode, recursive: true })
    const handle = await fs.open(this.filePath, 'a', logFileMode)
    try {
      const { birthtimeMs, size } = await handle.stat()
      this.bytesWritten = this.rotationFailed ? 0 : size
      this.openedAt = resolveOpenedAt(birthtimeMs, Date.now())
      // A file it may not read is continued the way this sink left it.
      this.midLine = (await endsInsideLine(this.filePath, size)) ?? this.midLine
    } catch (error) {
      await settle(handle.close())
      throw error
    }
    this.rotationFailed = false
    this.handle = handle
  }

  // Renaming the configured path moves the link when it is one. A second path
  // to the file would then stay on the old lines, so the file is renamed.
  private livePath(): string {
    return this.shared ? realPath(this.filePath) : this.filePath
  }

  private async maybeRotate(
    options: FileSinkOptions,
    trigger: 'interval' | 'size'
  ): Promise<void> {
    const rotation = options.logRotation
    if (
      !rotation ||
      (rotation.maxSize === undefined && rotation.interval === undefined)
    ) {
      return
    }

    try {
      const isDue =
        trigger === 'size'
          ? rotation.maxSize !== undefined &&
            this.bytesWritten > parseSize(rotation.maxSize)
          : rotation.interval !== undefined &&
            Date.now() - this.openedAt >= parseInterval(rotation.interval)
      if (!isDue) {
        return
      }

      if (trigger === 'interval') {
        const { size } = await (this.handle as FileHandle).stat()
        if (size === 0) {
          // An empty file is never archived, so its age is not a period that
          // ended. The handle stays open, which keeps this start until a restart.
          this.openedAt = Date.now()
          return
        }
      }

      // Writes that outpace compression would otherwise pile up raw rotated
      // files. Usually the previous archive is long finished and this does not
      // wait.
      await this.archive
      const { handle } = this
      this.handle = null
      this.bytesWritten = 0
      await handle?.close()
      const live = this.livePath()
      const rotated = await rotateFile(live)
      if (rotated) {
        // A link that is moved from here on does not move the log with it.
        this.filePath = live
        this.archive = queueArchive(
          live,
          rotated,
          rotation,
          options.onRotationError,
          options.logFileMode
        )
      }
    } catch (error) {
      this.rotationFailed = true
      reportRotationError(
        `[logixlysia] Failed to rotate log file ${this.filePath}:`,
        error,
        options.onRotationError
      )
    }
  }

  /** Resolves once every write issued so far has been written to the file. */
  async flush(): Promise<void> {
    await this.flushChain
    // Read after the chain: a batch it just wrote may have queued an archive.
    await this.archive
  }

  async close(): Promise<void> {
    const closed = this.closeAfter(this.flushChain)
    // A handle that fails to close rejects this call, not a later flush().
    const step = settle(closed)
    this.flushChain = step
    await closed
    await this.archive
    // A write issued while the handle was closing is queued behind that step
    // and reopens the file, so the sink stays registered for the next close.
    if (this.flushChain === step) {
      for (const [key, sink] of sinks) {
        if (sink === this) {
          sinks.delete(key)
        }
      }
    }
  }

  private async closeAfter(prior: Promise<void>): Promise<void> {
    await settle(prior)
    const { handle } = this
    this.handle = null
    await handle?.close()
  }
}

export const getFileSink = (filePath: string): FileSink => {
  const resolved = path.resolve(filePath)
  const known = sinks.get(resolved)
  if (known) {
    return known
  }
  // Two sinks on one file lose lines: the one that does not rotate keeps
  // writing to a file the other compresses and deletes. The links are read
  // again each time, because a rotation may have moved one.
  const file = realPath(resolved)
  const other = [...sinks.values()].find(
    ({ filePath: name }) => realPath(name) === file
  )
  const sink = other ?? new FileSink(resolved)
  sink.shared = other !== undefined
  sinks.set(resolved, sink)
  return sink
}

export const flushAllFileSinks = async (): Promise<void> => {
  await Promise.allSettled(
    [...new Set(sinks.values())].map(sink => sink.flush())
  )
}

export const closeAllFileSinks = async (
  onError?: (error: unknown) => void
): Promise<void> => {
  await Promise.all(
    [...new Set(sinks.values())].map(async sink => {
      try {
        await sink.close()
      } catch (error) {
        onError?.(error)
      }
    })
  )
}
