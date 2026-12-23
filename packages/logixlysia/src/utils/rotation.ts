import { promises as fs } from 'node:fs'
import path from 'node:path'

const SIZE_REGEX = /^(?<amount>\d+(?:\.\d+)?)(?<unit>[GKMgkm][Bb]?)$/u
const INTERVAL_REGEX = /^(?<amount>\d+)(?<unit>[dhw])$/iu
const DIGITS_REGEX = /^\d+$/u
const ROTATED_SUFFIX_REGEX =
  /^\.\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}(?:-\d{3})?(?:-\d+)?(?:\.gz)?$/u

const describeValue = (value: number | string): string =>
  typeof value === 'string' ? `'${value}'` : String(value)

const invalidSize = (option: string, value: number | string): never => {
  throw new Error(
    `${option} must be a positive number of bytes or a size such as '10m' (units k, m or g, optionally followed by b), got ${describeValue(value)}`
  )
}

const invalidInterval = (option: string, value: string): never => {
  throw new Error(
    `${option} must be a positive whole number followed by h, d or w, such as '12h', '7d' or '1w', got ${describeValue(value)}`
  )
}

export const parseSize = (
  value: number | string,
  option = 'logRotation.maxSize'
): number => {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) {
      return invalidSize(option, value)
    }
    return value
  }

  const trimmed = value.trim()
  if (trimmed !== '') {
    const asNumber = Number(trimmed)
    if (Number.isFinite(asNumber)) {
      if (asNumber <= 0) {
        return invalidSize(option, value)
      }
      return asNumber
    }
  }

  const match = trimmed.match(SIZE_REGEX)
  if (!match) {
    return invalidSize(option, value)
  }

  const amount = Number(match[1])
  const unit = match[2].toLowerCase()

  let base = 1024
  if (unit.startsWith('m')) {
    base = 1024 * 1024
  } else if (unit.startsWith('g')) {
    base = 1024 * 1024 * 1024
  }

  const bytes = Math.floor(amount * base)
  if (bytes < 1) {
    return invalidSize(option, value)
  }
  return bytes
}

export const parseInterval = (
  value: string,
  option = 'logRotation.interval'
): number => {
  const match = value.trim().match(INTERVAL_REGEX)
  if (!match) {
    return invalidInterval(option, value)
  }

  const amount = Number(match[1])
  if (!(amount > 0)) {
    return invalidInterval(option, value)
  }
  const unit = match[2].toLowerCase()

  let ms = 60 * 60 * 1000
  if (unit === 'd') {
    ms = 24 * 60 * 60 * 1000
  } else if (unit === 'w') {
    ms = 7 * 24 * 60 * 60 * 1000
  }

  return amount * ms
}

export const parseRetention = (
  value: number | string
): { type: 'count' | 'time'; value: number } => {
  if (typeof value === 'number') {
    if (!(Number.isInteger(value) && value > 0)) {
      throw new Error(
        `logRotation.maxFiles must be a positive integer count such as 10, or a duration string such as '7d', got ${value}`
      )
    }
    return { type: 'count', value }
  }
  if (DIGITS_REGEX.test(value.trim())) {
    const count = Number(value.trim())
    if (Number.isSafeInteger(count) && count > 0) {
      throw new Error(
        `logRotation.maxFiles got the string '${value}', which is read as a duration: use a string like '7d' to keep files for a time, or the number ${count} to keep that many files`
      )
    }
    throw new Error(
      `logRotation.maxFiles got the string '${value}', which is read as a duration: a count must be a positive integer such as 10, and a duration is a string such as '7d'`
    )
  }
  return { type: 'time', value: parseInterval(value, 'logRotation.maxFiles') }
}

export const shouldRotateBySize = async (
  filePath: string,
  maxSizeBytes: number
): Promise<boolean> => {
  try {
    const stat = await fs.stat(filePath)
    return stat.size > maxSizeBytes
  } catch {
    return false
  }
}

/** Whether the system refused a file operation with `code`. */
export const failedWith = (error: unknown, code: string): boolean =>
  error instanceof Error && 'code' in error && error.code === code

/** What `reading` gives, or `undefined` when nothing is there to read. */
export const ifThere = async <T>(
  reading: Promise<T>
): Promise<T | undefined> => {
  try {
    return await reading
  } catch (error) {
    if (failedWith(error, 'ENOENT')) {
      return undefined
    }
    throw error
  }
}

export const getRotatedFiles = async (filePath: string): Promise<string[]> => {
  const dir = path.dirname(filePath)
  const base = path.basename(filePath)
  const entries = (await ifThere(fs.readdir(dir))) ?? []

  // The whole suffix must be the timestamp, so `app.error.<timestamp>` is not
  // an archive of `app`.
  return entries
    .filter(
      name =>
        name.startsWith(base) &&
        ROTATED_SUFFIX_REGEX.test(name.slice(base.length))
    )
    .map(name => path.join(dir, name))
}
