import { promises as fs } from 'node:fs'
import path from 'node:path'

const SIZE_REGEX = /^(?<amount>\d+(?:\.\d+)?)(?<unit>[GKMgkm])[Bb]?$/u
const SIZE_UNITS: Record<string, number> = {
  g: 1024 ** 3,
  k: 1024,
  m: 1024 ** 2
}
const INTERVAL_REGEX = /^(?<amount>\d+)(?<unit>[dhw])$/iu
const HOUR_MS = 60 * 60 * 1000
const INTERVAL_UNITS: Record<string, number> = {
  d: 24 * HOUR_MS,
  h: HOUR_MS,
  w: 7 * 24 * HOUR_MS
}
const DIGITS_REGEX = /^\d+$/u
const ROTATED_SUFFIX_REGEX =
  /^\.\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}(?:-\d{3})?(?:-\d+)?(?:\.gz)?$/u

/** What an amount with a unit comes to, or `NaN` for another text. */
const amountOf = (
  text: string,
  pattern: RegExp,
  units: Record<string, number>
): number => {
  const match = pattern.exec(text)
  return match ? Number(match[1]) * units[match[2].toLowerCase()] : Number.NaN
}

export const parseSize = (value: number | string): number => {
  const text = typeof value === 'number' ? value : value.trim()
  const plain = Number(text)
  const bytes = Number.isFinite(plain)
    ? plain
    : Math.floor(amountOf(String(text), SIZE_REGEX, SIZE_UNITS))
  if (!(bytes > 0)) {
    const got = typeof value === 'string' ? `'${value}'` : value
    throw new Error(
      `logRotation.maxSize must be a positive number of bytes or a size such as '10m' (units k, m or g, optionally followed by b), got ${got}`
    )
  }
  return bytes
}

export const parseInterval = (
  value: string,
  option = 'logRotation.interval'
): number => {
  const ms = amountOf(value.trim(), INTERVAL_REGEX, INTERVAL_UNITS)
  if (!(ms > 0)) {
    throw new Error(
      `${option} must be a positive whole number followed by h, d or w, such as '12h', '7d' or '1w', got '${value}'`
    )
  }
  return ms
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
    const advice =
      Number.isSafeInteger(count) && count > 0
        ? `use a string like '7d' to keep files for a time, or the number ${count} to keep that many files`
        : "a count must be a positive integer such as 10, and a duration is a string such as '7d'"
    throw new Error(
      `logRotation.maxFiles got the string '${value}', which is read as a duration: ${advice}`
    )
  }
  return { type: 'time', value: parseInterval(value, 'logRotation.maxFiles') }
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
