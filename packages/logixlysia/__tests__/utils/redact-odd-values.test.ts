import { describe, expect, mock, test } from 'bun:test'
import { createLogger } from '../../src/logger'
import { stringifyForLog } from '../../src/utils/json'
import { redact } from '../../src/utils/redact'
import { spyConsole } from '../_helpers/console'
import { createMockRequest } from '../_helpers/request'

const SECRET = 'hunter2-secret-value'

const errorWithObjectMessage = (): Error => {
  const error = new Error('placeholder')
  ;(error as { message: unknown }).message = { code: 1, password: SECRET }
  return error
}

const errorWithThrowingGetter = (key: 'message' | 'name' | 'stack'): Error => {
  const error = new Error('boom')
  Object.defineProperty(error, key, {
    configurable: true,
    get() {
      throw new Error(`${key} is unreadable`)
    }
  })
  return error
}

class ThrowingMessageError extends Error {
  constructor() {
    super()
    this.name = 'ThrowingMessageError'
  }

  override get message(): string {
    throw new Error(`${this.name} has no message`)
  }
}

describe('redact with an error whose message is not a string', () => {
  test('keeps an object message and masks the secret in it', () => {
    const out = redact(errorWithObjectMessage())

    expect(out).toBeInstanceOf(Error)
    expect(typeof out.message).toBe('string')
    expect(out.message).toContain('"code":1')
    expect(JSON.stringify(out.message)).not.toContain(SECRET)
  })

  test('replaces a throwing message getter on a subclass', () => {
    const out = redact(new ThrowingMessageError())

    expect(out).toBeInstanceOf(Error)
    expect(out.message).toBe('[Unserializable]')
  })

  test.each(['message', 'name', 'stack'] as const)(
    'replaces a throwing own %s getter',
    key => {
      const out = redact(errorWithThrowingGetter(key))

      expect(out).toBeInstanceOf(Error)
      expect(out[key]).toBe('[Unserializable]')
    }
  )

  test('reads the message once', () => {
    const error = new Error('placeholder')
    const read = mock(() => 'mail alice@example.com')
    Object.defineProperty(error, 'message', { configurable: true, get: read })

    const out = redact(error)

    expect(read).toHaveBeenCalledTimes(1)
    expect(out.message).not.toContain('alice@example.com')
  })
})

describe('redact with a boxed primitive', () => {
  test('masks a boxed string as it masks the string', () => {
    const out = redact({ s: new Object('mail alice@example.com') })

    const written = stringifyForLog(out)
    expect(written).not.toContain('alice@example.com')
    expect(written).toContain('mail ')
  })

  test('writes a boxed number and boolean as their values', () => {
    const out = redact({ b: new Object(true), n: new Object(5) })

    expect(stringifyForLog(out)).toBe('{"b":true,"n":5}')
  })
})

describe('logging an error whose message is an object', () => {
  test('writes the line', () => {
    const transport = mock(() => {})
    const logger = createLogger({
      config: {
        autoRedact: true,
        consoleFormat: 'json',
        disableFileLogging: true,
        transports: [{ log: transport }],
        useColors: false
      }
    })
    const { spies, restore } = spyConsole(['error', 'warn'])

    try {
      logger.error(createMockRequest('http://localhost/test'), 'failed', {
        cause: errorWithObjectMessage()
      })
    } finally {
      restore()
    }

    expect(spies.error).toHaveBeenCalledTimes(1)
    const [output] = spies.error.mock.calls[0] as [string]
    expect(output).toContain('code')
    expect(output).not.toContain(SECRET)
    expect(transport).toHaveBeenCalledTimes(1)
  })
})
