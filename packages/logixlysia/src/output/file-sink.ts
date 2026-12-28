import { existsSync, promises as fs, readlinkSync } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import path from 'node:path'
import type { LogRotationConfig } from '../interfaces'
import { failedWith, parseInterval, parseSize } from '../utils/rotation'
import { settle } from '../utils/settle'
import { writeWhole } from './fs'
import { queueArchive, rotateFile } from './rotation-manager'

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
  /** A network disk may report a lost write only when its file is closed. */
  onCloseError?: (error: unknown) => void
  onLostLine?: (error: unknown) => void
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
  /** What each line came with, which has the hook to call if it is lost. */
  options: FileSinkOptions[]
}

const FIRST_BLOCK_BYTES = 64 * 1024
const MAX_BLOCK_BYTES = 1024 * 1024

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

/** `name` with the first link on the way replaced by what it points to. */
const followLink = (name: string): string | undefined => {
  const parent = path.dirname(name)
  if (parent === name) {
    return
  }
  const before = followLink(parent)
  if (before !== undefined) {
    return `${before}/${path.basename(name)}`
  }
  try {
    const target = readlinkSync(name)
    // Joined as text, because a `..` after a link leads out of its target.
    return path.isAbsolute(target) ? target : `${parent}/${target}`
  } catch {
    // Not a link, or not there yet.
  }
}

/** The file that `name` leads to, also when it is not there yet. */
const realPath = (name: string): string => {
  let real = name
  // Links can form a loop, so it stops after 40 of them, as Linux does.
  for (let links = 0; links < 40; links += 1) {
    const next = followLink(real)
    // The link behind /dev/stdout can name a pipe, which has no path.
    if (next === undefined || (existsSync(real) && !existsSync(next))) {
      break
    }
    real = next
  }
  return path.normalize(real)
}

const sinks = new Map<string, FileSink>()

export class FileSink {
  readonly filePath: string
  private handle: FileHandle | null = null
  private bytesWritten = 0
  private openedAt = 0
  private rotationFailed = false
  /** The file stops inside a line, so the next write starts a new one. */
  private midLine = false
  latestOptions: FileSinkOptions = {}
  /** Takes the next lines, until the write before it has ended. */
  private block: Block | null = null
  /** Two take turns: one fills while the other is written. */
  private spares: Buffer[] = []
  /** Doubled when a block is full, so that a quiet app holds little. */
  private blockBytes = FIRST_BLOCK_BYTES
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
  async write(line: string, options: FileSinkOptions): Promise<void> {
    const { promise: lost, reject }: PromiseWithResolvers<never> =
      Promise.withResolvers()
    this.add(line, {
      ...options,
      onLostLine: error => {
        options.onLostLine?.(error)
        reject(error)
      }
    })
    await Promise.race([this.flushChain, lost])
  }

  /**
   * Adds `line` to the next write. Nothing here waits for the disk, because a
   * promise for each line of a slow one adds up.
   */
  add(line: string, options: FileSinkOptions): void {
    // Always use the latest call's options, in case config differs between
    // calls to the same path (e.g. in tests).
    this.latestOptions = options

    // UTF-8 takes at most three bytes for each unit of a string. Bun 1.3 counts
    // too few in Buffer.byteLength() for a text with half a surrogate pair.
    const block = this.blockFor(line.length * 3)
    const start = block.ends.at(-1) ?? 1
    block.ends.push(start + block.bytes.write(line, start))
    block.options.push(options)
  }

  /** The open block, or a new one when `size` more bytes may not fit in it. */
  private blockFor(size: number): Block {
    const { block } = this
    if (block && (block.ends.at(-1) ?? 1) + size <= block.bytes.length) {
      return block
    }
    if (block && this.blockBytes < MAX_BLOCK_BYTES) {
      this.blockBytes *= 2
      this.spares = []
    }
    const bytes =
      size < this.blockBytes
        ? (this.spares.pop() ?? Buffer.allocUnsafe(this.blockBytes))
        : Buffer.allocUnsafe(size + 1)
    this.block = { bytes, ends: [], options: [] }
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
    if (block.bytes.length === this.blockBytes && this.spares.length < 2) {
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
    { bytes, ends, options: given }: Block,
    start: number,
    end: number
  ): Promise<void> {
    const options = this.latestOptions
    let from = ends[start - 1] ?? 1
    let taken = from

    try {
      await this.ensureOpen(options)
      await this.maybeRotate(options, 'interval')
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
      await settle(this.countRefused((ends[end - 1] ?? 0) - taken))
      // A full disk takes what fits first, so the lines that are whole in the
      // file are not lost. The others are reported before a rotation, which can
      // fail as well.
      for (let index = start; index < end; index += 1) {
        if ((ends[index] ?? 0) > taken) {
          given[index]?.onLostLine?.(error)
        }
      }
    }

    // After a failed write too. A file that was cut short past maxSize takes no
    // more lines, so waiting for a write that works would never rotate it.
    await this.maybeRotate(options, 'size')
  }

  // A failed rotation starts the count over, and a file at its limit takes
  // nothing that would raise it again. So the size is read from the file, and
  // what it refused is added, as after a write that works.
  private async countRefused(bytes: number): Promise<void> {
    if (this.handle) {
      const { size } = await this.handle.stat()
      this.bytesWritten = size + bytes
    }
  }

  private async ensureOpen(options: FileSinkOptions): Promise<void> {
    if (this.handle) {
      return
    }

    const { logDirMode: mode = 0o700, logFileMode = 0o600 } = options
    await fs.mkdir(path.dirname(this.filePath), { mode, recursive: true })
    const handle = await fs.open(this.filePath, 'a', logFileMode)
    try {
      const { birthtimeMs, size } = await handle.stat()
      // The next try waits for as long as if the last one had worked.
      this.bytesWritten = this.rotationFailed ? 0 : size
      this.openedAt = resolveOpenedAt(
        this.rotationFailed ? undefined : birthtimeMs,
        Date.now()
      )
      // A file it may not read is continued the way this sink left it.
      this.midLine = (await endsInsideLine(this.filePath, size)) ?? this.midLine
    } catch (error) {
      await settle(handle.close())
      throw error
    }
    this.rotationFailed = false
    this.handle = handle
  }

  private async maybeRotate(
    options: FileSinkOptions,
    trigger: 'interval' | 'size'
  ): Promise<void> {
    const rotation = options.logRotation
    if (!rotation) {
      return
    }

    try {
      // A clock set back would make the file wait until it had caught up.
      this.openedAt = Math.min(this.openedAt, Date.now())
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
      const rotated = await rotateFile(this.filePath)
      if (rotated) {
        this.archive = queueArchive(
          this.filePath,
          rotated,
          rotation,
          options.onRotationError,
          options.logFileMode
        )
      }
    } catch (error) {
      this.rotationFailed = true
      options.onRotationError?.(error)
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
  const name = path.resolve(filePath)
  const known = sinks.get(name)
  if (known) {
    return known
  }
  // Two sinks on one file lose lines: the one that does not rotate keeps
  // writing to a file the other compresses and deletes. The links are followed
  // once, so a link stays one: a rotation renames the file it leads to.
  const file = realPath(name)
  const sink = sinks.get(file) ?? new FileSink(file)
  sinks.set(file, sink)
  sinks.set(name, sink)
  return sink
}

export const flushAllFileSinks = async (): Promise<void> => {
  await Promise.allSettled(
    [...new Set(sinks.values())].map(sink => sink.flush())
  )
}

export const closeAllFileSinks = async (): Promise<void> => {
  await Promise.all(
    [...new Set(sinks.values())].map(sink =>
      settle(sink.close(), error => sink.latestOptions.onCloseError?.(error))
    )
  )
}
