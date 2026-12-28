import type { Stats } from 'node:fs'
import { happens } from './sim'

/**
 * A disk in memory below `ROOT`. Every operation ends when the seed says so,
 * and a full disk takes what fits, as a real one does. Paths outside `ROOT`
 * reach the real `node:fs`.
 */
export const ROOT = '/gauntlet'
/** A symlink to `ROOT/logs`. */
export const LINK = `${ROOT}/link`

interface Inode {
  born: number
  data: Buffer
  mode: number
  mtime: number
}

const NEWLINE = 10

type Fault = 'close' | 'mkdir' | 'open' | 'readdir' | 'rename' | 'stat'

const fs = process.getBuiltinModule('node:fs')
const { Readable, Transform, Writable } =
  process.getBuiltinModule('node:stream')
const zlib = process.getBuiltinModule('node:zlib')

export const disk = {
  /** Writes cut right before a newline, which leaves a line that reads as whole. */
  bare: 0,
  /** What a full disk left of the lines it cut. */
  cuts: new Set<string>(),
  dirs: new Set<string>(),
  /** How many more times each operation fails. */
  faults: new Map<Fault, number>(),
  files: new Map<string, Inode>(),
  /** Bytes that still fit. */
  free: Number.POSITIVE_INFINITY,
  /** File handles open now. */
  open: 0,
  /** Rotated files, in the order they were renamed. */
  renamed: [] as string[],
  /** Faults that hit, full writes included. */
  struck: 0
}

export const resetDisk = (): void => {
  disk.bare = 0
  disk.cuts.clear()
  disk.dirs = new Set([`${ROOT}/logs`])
  disk.faults.clear()
  disk.files.clear()
  disk.free = Number.POSITIVE_INFINITY
  disk.open = 0
  disk.renamed = []
  disk.struck = 0
}

const failure = (code: string, what: string): Error =>
  Object.assign(new Error(`${code}: ${what}`), { code })

const real = (path: unknown): string =>
  String(path).replace(new RegExp(`^${LINK}(?=/|$)`, 'u'), `${ROOT}/logs`)

const act = async <T>(kind: Fault | undefined, work: () => T): Promise<T> => {
  await happens()
  const left = kind ? (disk.faults.get(kind) ?? 0) : 0
  if (kind && left > 0) {
    disk.faults.set(kind, left - 1)
    disk.struck += 1
    throw failure('EIO', `simulated ${kind} failure`)
  }
  return work()
}

const find = (path: unknown): Inode => {
  const inode = disk.files.get(real(path))
  if (!inode) {
    throw failure('ENOENT', `no such file, '${path}'`)
  }
  return inode
}

const statsOf = ({ born, data, mode, mtime }: Inode): Stats =>
  ({
    atime: new Date(mtime),
    birthtimeMs: born,
    isDirectory: () => false,
    isFile: () => true,
    mode,
    mtime: new Date(mtime),
    mtimeMs: mtime,
    size: data.length
  }) as unknown as Stats

/** Puts what fits at the end of the file; a full disk refuses the rest. */
const append = (inode: Inode, bytes: Uint8Array): number => {
  const fits = Math.min(bytes.length, disk.free)
  if (fits < bytes.length) {
    disk.struck += 1
    disk.bare += fits > 0 && bytes[fits] === NEWLINE ? 1 : 0
  }
  if (fits === 0 && bytes.length > 0) {
    throw failure('ENOSPC', 'no space left on device, write')
  }
  disk.free -= fits
  inode.data = Buffer.concat([inode.data, bytes.subarray(0, fits)])
  inode.mtime = Date.now()
  if (fits < bytes.length && bytes[fits] !== NEWLINE) {
    disk.cuts.add(
      inode.data.subarray(inode.data.lastIndexOf('\n') + 1).toString()
    )
  }
  return fits
}

const handleOf = (inode: Inode): object => {
  let isOpen = true
  disk.open += 1
  const release = (): void => {
    disk.open -= isOpen ? 1 : 0
    isOpen = false
  }
  const handle = {
    close: async () => {
      if (isOpen) {
        // Linux frees the descriptor also when close() fails.
        release()
        await act('close', () => true)
      }
    },
    createReadStream: () =>
      Readable.from([inode.data]).on('close', () => release()),
    // As on Bun 1.3: the rest of a write that was cut short is dropped.
    createWriteStream: () =>
      new Writable({
        final: done => {
          release()
          done()
        },
        write: (chunk: Buffer, _encoding, done) => {
          try {
            append(inode, chunk)
            done()
          } catch (error) {
            done(error as Error)
          }
        }
      }),
    read: (into: Buffer, offset: number, length: number, position: number) =>
      act(undefined, () => ({
        buffer: into,
        bytesRead: inode.data.copy(into, offset, position, position + length)
      })),
    stat: () => act('stat', () => statsOf(inode)),
    write: (bytes: Buffer | string, offset = 0, length?: number) =>
      act(undefined, () => {
        const buffer = Buffer.from(bytes as Buffer)
        const end = length === undefined ? undefined : offset + length
        return {
          buffer,
          bytesWritten: append(inode, buffer.subarray(offset, end))
        }
      }),
    writeFile: (bytes: Buffer | string) =>
      act(undefined, () => {
        const buffer = Buffer.from(bytes as Buffer)
        if (append(inode, buffer) < buffer.length) {
          throw failure('ENOSPC', 'no space left on device, write')
        }
      })
  }
  return Object.assign(handle, { appendFile: handle.writeFile })
}

/** Leaves `text` in a file, as an earlier process would. */
export const plant = (path: string, text: string): void => {
  const now = Date.now()
  const data = Buffer.from(text)
  disk.files.set(path, { born: now, data, mode: 0o600, mtime: now })
}

const parentOf = (path: string): string => path.slice(0, path.lastIndexOf('/'))

const openFile = (path: unknown, flags = 'r', mode = 0o666): Promise<object> =>
  act('open', () => {
    const name = real(path)
    if (!disk.dirs.has(parentOf(name))) {
      throw failure('ENOENT', `no such directory, '${name}'`)
    }
    if (flags === 'r') {
      return handleOf(find(name))
    }
    const now = Date.now()
    const inode = disk.files.get(name) ?? {
      born: now,
      data: Buffer.alloc(0),
      mode,
      mtime: now
    }
    if (flags === 'w') {
      inode.data = Buffer.alloc(0)
    }
    disk.files.set(name, inode)
    return handleOf(inode)
  })

const remove = (path: unknown): Promise<void> =>
  act(undefined, () => {
    const inode = disk.files.get(real(path))
    disk.free += inode?.data.length ?? 0
    disk.files.delete(real(path))
  })

type AnyFn = (...args: never[]) => unknown

const fakes: Record<string, AnyFn> = {
  mkdir: (path: string) =>
    act('mkdir', () => {
      disk.dirs.add(real(path))
    }),
  open: openFile,
  readdir: (path: string) =>
    act('readdir', () =>
      [...disk.files.keys()]
        .filter(name => parentOf(name) === real(path))
        .map(name => name.slice(name.lastIndexOf('/') + 1))
    ),
  rename: (from: string, to: string) =>
    act('rename', () => {
      const inode = find(from)
      disk.files.delete(real(from))
      disk.files.set(real(to), inode)
      disk.renamed.push(real(to))
    }),
  rm: remove,
  stat: (path: string) => act(undefined, () => statsOf(find(path))),
  unlink: remove,
  utimes: (path: string, _atime: unknown, mtime: Date | number) =>
    act(undefined, () => {
      find(path).mtime = mtime instanceof Date ? mtime.getTime() : mtime * 1000
    })
}

const isOurs = (path: unknown): boolean =>
  typeof path === 'string' && path.startsWith(ROOT)

const divert = (target: object, name: string, fake: AnyFn): void => {
  const original = Reflect.get(target, name) as AnyFn
  Reflect.set(target, name, (...args: never[]) =>
    isOurs(args[0]) ? fake(...args) : original(...args)
  )
}

/** Has to run before anything from `src` is imported, which binds by name. */
export const installDisk = (): void => {
  for (const [name, fake] of Object.entries(fakes)) {
    divert(fs.promises, name, fake)
  }
  divert(fs, 'existsSync', (path: string) => {
    const name = real(path)
    return disk.dirs.has(name) || disk.files.has(name)
  })
  divert(fs, 'readlinkSync', (path: string) => {
    if (path !== LINK) {
      throw failure('EINVAL', `not a link, '${path}'`)
    }
    return `${ROOT}/logs`
  })
  // The real one works off this thread, where the scheduler cannot see it.
  Reflect.set(zlib, 'createGzip', () => {
    const chunks: Buffer[] = []
    return new Transform({
      flush: done => done(null, zlib.gzipSync(Buffer.concat(chunks))),
      transform: (chunk: Buffer, _encoding, done) => {
        chunks.push(chunk)
        done()
      }
    })
  })
}
