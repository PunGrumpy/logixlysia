import { describe, expect, test } from 'bun:test'
import { resolveOptions } from '../../src/config/resolve-options'

const messageFor = (options: Parameters<typeof resolveOptions>[0]): string => {
  try {
    resolveOptions(options)
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  return ''
}

describe('startup error messages name the option and what it accepts', () => {
  test('maxSize', () => {
    const message = messageFor({ config: { logRotation: { maxSize: '10x' } } })
    expect(message).toContain('logRotation.maxSize')
    expect(message).toContain("'10x'")
    expect(message).toContain("'10m'")
    expect(message).toContain('k, m or g')
  })

  test('interval', () => {
    const message = messageFor({ config: { logRotation: { interval: '10' } } })
    expect(message).toContain('logRotation.interval')
    expect(message).toContain("'10'")
    expect(message).toContain('h, d or w')
    expect(message).toContain("'7d'")
  })

  test('maxFiles given a numeric string explains duration versus count', () => {
    const message = messageFor({ config: { logRotation: { maxFiles: '10' } } })
    expect(message).toContain('logRotation.maxFiles')
    expect(message).toContain("'10'")
    expect(message).toContain('duration')
    expect(message).toContain("'7d'")
    expect(message).toContain('the number 10')
  })

  test('maxFiles given a zero string does not suggest the number 0', () => {
    const message = messageFor({ config: { logRotation: { maxFiles: '0' } } })
    expect(message).toContain("'0'")
    expect(message).not.toContain('the number')
    expect(message).toContain('positive integer such as 10')
    expect(message).toContain("'7d'")
  })

  test('maxFiles given a zero-padded string suggests the normalised number', () => {
    const message = messageFor({ config: { logRotation: { maxFiles: '010' } } })
    expect(message).toContain("'010'")
    expect(message).toContain('the number 10 ')
    expect(message).not.toContain('the number 010')
  })

  test('maxFiles given a bad number', () => {
    const message = messageFor({ config: { logRotation: { maxFiles: 2.5 } } })
    expect(message).toContain('logRotation.maxFiles')
    expect(message).toContain('2.5')
    expect(message).toContain('positive integer')
  })

  test('maxFiles given a bad duration names maxFiles, not interval', () => {
    const message = messageFor({ config: { logRotation: { maxFiles: '5x' } } })
    expect(message).toContain('logRotation.maxFiles')
    expect(message).toContain("'5x'")
    expect(message).not.toContain('logRotation.interval')
  })

  test('compression', () => {
    const message = messageFor({
      config: { logRotation: { compression: 'zip' as never } }
    })
    expect(message).toContain('logRotation.compression')
    expect(message).toContain("'zip'")
    expect(message).toContain("'gzip'")
    expect(message).toContain('default')
    expect(message).toContain('compress to false')
    expect(message).not.toContain('left out')
  })

  test('preset lists every accepted name', () => {
    const message = messageFor({ preset: 'production' as never })
    expect(message).toContain('preset')
    expect(message).toContain("'production'")
    for (const name of ['dev', 'prod', 'json']) {
      expect(message).toContain(`'${name}'`)
    }
  })
})
