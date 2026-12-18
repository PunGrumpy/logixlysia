import { describe, expect, test } from 'bun:test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  getRotatedFiles,
  parseInterval,
  parseRetention,
  parseSize
} from '../../src/utils/rotation'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

const KB = 1024
const MB = 1024 * 1024
const GB = 1024 * 1024 * 1024

const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000
const WEEK_MS = 604_800_000

describe('parseSize', () => {
  test('passes a plain number through', () => {
    expect(parseSize(1024)).toBe(1024)
  })

  test('parses a plain numeric string', () => {
    expect(parseSize('2048')).toBe(2048)
  })

  test('parses kilobyte forms', () => {
    expect(parseSize('10k')).toBe(10 * KB)
    expect(parseSize('10kb')).toBe(10 * KB)
  })

  test('parses megabyte forms', () => {
    expect(parseSize('1m')).toBe(1 * MB)
    expect(parseSize('1MB')).toBe(1 * MB)
  })

  test('parses gigabyte forms', () => {
    expect(parseSize('1g')).toBe(1 * GB)
  })

  test('parses fractional sizes', () => {
    expect(parseSize('1.5k')).toBe(1536)
  })

  test('throws on unparseable strings', () => {
    expect(() => parseSize('abc')).toThrow('logRotation.maxSize must be')
    expect(() => parseSize('10x')).toThrow('logRotation.maxSize must be')
  })

  test('rejects empty and negative string sizes', () => {
    expect(() => parseSize('')).toThrow('logRotation.maxSize must be')
    expect(() => parseSize('-5')).toThrow('logRotation.maxSize must be')
  })

  test('rejects zero, negative, and non-finite number sizes', () => {
    expect(() => parseSize(0)).toThrow('logRotation.maxSize must be')
    expect(() => parseSize(-1)).toThrow('logRotation.maxSize must be')
    expect(() => parseSize(Number.NaN)).toThrow('logRotation.maxSize must be')
  })

  test('rejects a zero size given with a unit', () => {
    expect(() => parseSize('0k')).toThrow('logRotation.maxSize must be')
    expect(() => parseSize('0.0001k')).toThrow('logRotation.maxSize must be')
  })
})

describe('parseInterval', () => {
  test('parses hours', () => {
    expect(parseInterval('1h')).toBe(HOUR_MS)
  })

  test('parses days', () => {
    expect(parseInterval('2d')).toBe(2 * DAY_MS)
  })

  test('parses weeks', () => {
    expect(parseInterval('1w')).toBe(WEEK_MS)
  })

  test('throws on invalid formats', () => {
    expect(() => parseInterval('1x')).toThrow('logRotation.interval must be')
    expect(() => parseInterval('')).toThrow('logRotation.interval must be')
    expect(() => parseInterval('h')).toThrow('logRotation.interval must be')
  })

  test('rejects a zero interval', () => {
    expect(() => parseInterval('0h')).toThrow('logRotation.interval must be')
  })
})

describe('parseRetention', () => {
  test('treats a number as a count', () => {
    expect(parseRetention(5)).toEqual({ type: 'count', value: 5 })
  })

  test('treats a string as a time interval', () => {
    expect(parseRetention('7d')).toEqual({ type: 'time', value: 7 * DAY_MS })
  })

  test('throws on a non-integer count', () => {
    expect(() => parseRetention(2.5)).toThrow(
      "logRotation.maxFiles must be a positive integer count such as 10, or a duration string such as '7d', got 2.5"
    )
  })

  test('throws on zero', () => {
    expect(() => parseRetention(0)).toThrow(
      "logRotation.maxFiles must be a positive integer count such as 10, or a duration string such as '7d', got 0"
    )
  })

  test('throws on a negative count', () => {
    expect(() => parseRetention(-1)).toThrow(
      "logRotation.maxFiles must be a positive integer count such as 10, or a duration string such as '7d', got -1"
    )
  })

  test('rejects a zero retention interval', () => {
    expect(() => parseRetention('0d')).toThrow('logRotation.maxFiles must be')
  })
})

describe('getRotatedFiles', () => {
  test('returns only rotated sibling files', async () => {
    const dir = await createTempDir()
    try {
      const filePath = path.join(dir, 'app.log')

      await fs.writeFile(filePath, 'live')
      await fs.writeFile(`${filePath}.2026-01-02-03-04-05`, 'a')
      await fs.writeFile(`${filePath}.2026-01-02-03-04-05-123-9999999`, 'b')
      await fs.writeFile(`${filePath}.2026-01-02-03-04-05.gz`, 'c')
      await fs.writeFile(`${filePath}.backup`, 'd')

      const rotated = await getRotatedFiles(filePath)
      const names = rotated
        .map(p => p.slice(dir.length + 1))
        .toSorted((a, b) => a.localeCompare(b))

      expect(names).toEqual(
        [
          'app.log.2026-01-02-03-04-05',
          'app.log.2026-01-02-03-04-05-123-9999999',
          'app.log.2026-01-02-03-04-05.gz'
        ].toSorted((a, b) => a.localeCompare(b))
      )
    } finally {
      await removeTempDir(dir)
    }
  })

  test('leaves out the archives of a log whose name extends this one', async () => {
    const dir = await createTempDir()
    try {
      const filePath = path.join(dir, 'app')

      await fs.writeFile(`${filePath}.2026-01-02-03-04-05`, 'own')
      await fs.writeFile(`${filePath}.error.2026-01-02-03-04-05`, 'sibling')
      await fs.writeFile(`${filePath}.bak.2026-01-02-03-04-05.gz`, 'user file')

      const rotated = await getRotatedFiles(filePath)
      expect(rotated.map(p => p.slice(dir.length + 1))).toEqual([
        'app.2026-01-02-03-04-05'
      ])
    } finally {
      await removeTempDir(dir)
    }
  })

  test('returns an empty array when the directory is missing', async () => {
    const rotated = await getRotatedFiles('/nonexistent-dir-xyz/app.log')
    expect(rotated).toEqual([])
  })
})
