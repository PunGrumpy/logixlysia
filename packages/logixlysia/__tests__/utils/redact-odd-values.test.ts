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

const ADDRESS = 'alice@example.com'
const BOXED_TEXT = `mail ${ADDRESS}`

// A String subclass's prototype with a tag getter, built without a class.
const TAGGED_STRING_PROTO: object = Object.create(String.prototype, {
  [Symbol.toStringTag]: {
    get(this: string): string {
      return `Tagged${this.length}`
    }
  }
})

const boxedStringsWithOddTags = (): [string, () => object][] => [
  [
    'an own tag',
    () => {
      const box = new Object(BOXED_TEXT)
      Object.defineProperty(box, Symbol.toStringTag, { value: 'Custom' })
      return box
    }
  ],
  [
    'a tag getter that throws',
    () => {
      const box = new Object(BOXED_TEXT)
      Object.defineProperty(box, Symbol.toStringTag, {
        get() {
          throw new Error('no tag')
        }
      })
      return box
    }
  ],
  [
    'a String subclass with a tag getter',
    () => Object.setPrototypeOf(new Object(BOXED_TEXT), TAGGED_STRING_PROTO)
  ]
]

describe('redact with a boxed string whose tag is not String', () => {
  test.each(boxedStringsWithOddTags())('masks one with %s', (_, make) => {
    expect(redact<unknown>(make())).toBe('mail [REDACTED]')
  })

  test.each(boxedStringsWithOddTags())(
    'masks one with %s under a key',
    (_, make) => {
      const written = stringifyForLog(redact({ s: make() }))
      expect(written).not.toContain(ADDRESS)
      expect(written).toContain('mail ')
    }
  )

  test.each(boxedStringsWithOddTags())(
    'masks one with %s as an error message',
    (_, make) => {
      const error = new Error('placeholder')
      ;(error as { message: unknown }).message = make()
      const { message } = redact(error)
      expect(message).not.toContain(ADDRESS)
      expect(message).toContain('mail ')
    }
  )

  test('walks an object with a tag as a record', () => {
    const tagged = { [Symbol.toStringTag]: 'Custom', password: SECRET }
    expect(stringifyForLog(redact({ tagged }))).toBe(
      '{"tagged":{"password":"[REDACTED]"}}'
    )
  })
})

const revokedProxy = (): object => {
  const { proxy, revoke } = Proxy.revocable({ a: 1 }, {})
  revoke()
  return proxy
}

const protoThrows = (): object =>
  new Proxy(
    {},
    {
      getPrototypeOf() {
        throw new Error('no proto')
      }
    }
  )

describe('redact with a proxy that throws on every read', () => {
  test.each([
    ['a revoked proxy', revokedProxy],
    ['a getPrototypeOf trap that throws', protoThrows]
  ])('writes %s as unserializable', (_, make) => {
    expect(redact<unknown>(make())).toBe('[Unserializable]')
  })

  test('keeps the rest of the record around a revoked proxy', () => {
    expect(redact<unknown>({ ok: 'yes', x: revokedProxy() })).toEqual({
      ok: 'yes',
      x: '[Unserializable]'
    })
  })

  test('keeps an error whose message is a revoked proxy', () => {
    const error = new Error('placeholder')
    ;(error as { message: unknown }).message = revokedProxy()
    const out = redact(error)
    expect(out).toBeInstanceOf(Error)
    expect(out.message).toContain('[Unserializable]')
  })
})

const domExceptionWithThrowingCode = (): DOMException => {
  const error = new DOMException('boom')
  Object.defineProperty(error, 'code', {
    configurable: true,
    get() {
      throw new Error('no code')
    }
  })
  return error
}

const errorProxy = (trap: 'getOwnPropertyDescriptor' | 'ownKeys'): Error =>
  new Proxy(Object.assign(new Error('boom'), { code: 'EPIPE' }), {
    [trap]() {
      throw new Error(`no ${trap}`)
    }
  })

describe('redact with an error whose own fields cannot be read', () => {
  test.each([
    ['a proxied DOMException', () => new Proxy(new DOMException('boom'), {})],
    [
      'an object made from the DOMException prototype',
      () => Object.create(DOMException.prototype) as DOMException
    ],
    ['a DOMException whose code getter throws', domExceptionWithThrowingCode],
    ['an error whose ownKeys trap throws', () => errorProxy('ownKeys')],
    [
      'an error whose getOwnPropertyDescriptor trap throws',
      () => errorProxy('getOwnPropertyDescriptor')
    ]
  ])('does not throw for %s', (_, make) => {
    expect(() => redact(make())).not.toThrow()
  })

  test('writes the fields of a proxied DOMException it cannot read', () => {
    // Its getters reject a Proxy receiver, so nothing past the tag is readable.
    const out = redact(new Proxy(new DOMException('boom'), {}))
    expect(out).toBeInstanceOf(Error)
    expect(out.message).toBe('[Unserializable]')
    expect(() => out.code).not.toThrow()
  })

  test('keeps the message of a DOMException whose code getter throws', () => {
    const out = redact(domExceptionWithThrowingCode())
    expect(out.message).toBe('boom')
    expect(() => out.code).not.toThrow()
  })

  test('keeps the message of an error whose ownKeys trap throws', () => {
    expect(redact(errorProxy('ownKeys')).message).toBe('boom')
  })

  test('keeps an error whose getOwnPropertyDescriptor trap throws', () => {
    expect(redact(errorProxy('getOwnPropertyDescriptor'))).toMatchObject({
      code: 'EPIPE',
      message: 'boom'
    })
  })
})

describe('redact with an object made from an error', () => {
  test('shows no stack when its own was removed', () => {
    const made = Object.create(new Error(`password=${SECRET}`)) as Error
    made.stack = undefined

    expect(redact(made).stack).toBeUndefined()
  })
})

describe('redact with an error message that walks to a string', () => {
  test('writes a message that is the error itself as [Circular]', () => {
    const error = new Error('placeholder')
    ;(error as { message: unknown }).message = error
    expect(redact(error).message).toBe('[Circular]')
  })

  test('writes a message whose toJSON throws as [Unserializable]', () => {
    const error = new Error('placeholder')
    ;(error as { message: unknown }).message = {
      toJSON() {
        throw new Error('no json')
      }
    }
    expect(redact(error).message).toBe('[Unserializable]')
  })

  test('writes a boxed string message without quotes', () => {
    const error = new Error('placeholder')
    ;(error as { message: unknown }).message = new Object(
      'mail alice@example.com'
    )
    expect(redact(error).message).toBe('mail [REDACTED]')
  })
})

describe('redact with a tagged object that is not a string box', () => {
  test('walks an instance with a tag getter as a record, as main does', () => {
    const readTag = mock(() => 'Account')
    // A class's layout: the tag getter on the prototype, fields on the instance.
    const accountProto = {
      get [Symbol.toStringTag](): string {
        return readTag()
      }
    }
    const account = Object.assign(Object.create(accountProto) as object, {
      password: SECRET
    })

    const written = stringifyForLog(redact({ account }))

    expect(written).toBe('{"account":{"password":"[REDACTED]"}}')
    expect(readTag).not.toHaveBeenCalled()
  })

  test('writes a tagged Number box as its number', () => {
    const box = new Object(5)
    Object.defineProperty(box, Symbol.toStringTag, { value: 'Custom' })

    expect(() => redact({ n: box })).not.toThrow()
    expect(stringifyForLog(redact({ n: box }))).toBe('{"n":5}')
  })
})

describe('redact with an error message written through toJSON', () => {
  test('masks the text a Date message writes', () => {
    const date = new Date(0)
    Object.defineProperty(date, 'toJSON', {
      value: () => 'mail alice@example.com'
    })
    const error = new Error('placeholder')
    ;(error as { message: unknown }).message = date

    const { message } = redact(error)

    expect(message).not.toContain('alice@example.com')
    expect(message).toContain('mail ')
  })

  test('writes an object message with a masked key once masked', () => {
    expect(redact(errorWithObjectMessage()).message).toBe(
      '{"code":1,"password":"[REDACTED]"}'
    )
  })
})

const BEARER_TEXT = 'Bearer abcdefgh12345678'

describe('redact with a Proxy around a String box', () => {
  test('masks it as the string it holds', () => {
    const proxy = new Proxy(new Object(BEARER_TEXT), {})
    expect(redact<unknown>(proxy)).toBe(redact(BEARER_TEXT))
  })

  test('masks it under a key', () => {
    const proxy = new Proxy(new Object(BEARER_TEXT), {})
    expect(redact<unknown>({ s: proxy })).toEqual({ s: redact(BEARER_TEXT) })
  })

  test('walks an object shaped like frozen arguments as a record', () => {
    // A frozen `arguments` object's shape: a fixed, hidden `length`.
    const args = Object.freeze(
      Object.defineProperty({ 0: { a: 1 }, 1: 'xy' }, 'length', { value: 2 })
    )

    expect(() => redact(args)).not.toThrow()
    expect(stringifyForLog(redact(args))).toBe('{"0":{"a":1},"1":"xy"}')
  })
})

describe('redact with a record shaped like a string box', () => {
  test('walks one with keys beyond its indices as a record', () => {
    const record = Object.freeze(
      Object.defineProperty({ 0: 'a', 1: 'b', ok: true }, 'length', {
        value: 2
      })
    )

    expect(stringifyForLog(redact(record))).toBe('{"0":"a","1":"b","ok":true}')
  })

  test.each([Infinity, 2n ** 80n, Symbol('length'), 1.5])(
    'walks one whose hidden length is %p as a record',
    length => {
      const page = Object.defineProperty({ rows: 2 }, 'length', {
        value: length
      })

      expect(redact({ page })).toEqual({ page })
    }
  )
})

describe('redact with a Proxy whose hidden length is huge', () => {
  test('writes it as unserializable without reading every index', () => {
    const target = Object.defineProperty({}, 'length', { value: 1e9 })
    const proxy = new Proxy(target, { get: () => 'a' })

    const started = performance.now()
    const out = redact<unknown>(proxy)

    expect(performance.now() - started).toBeLessThan(1000)
    expect(out).toBe('[Unserializable]')
  })
})

describe('redact with an error name', () => {
  test('masks a secret in a string name', () => {
    const error = new Error('x')
    error.name = 'Bearer abcdefgh12345678'

    expect(redact(error).name).toBe(redact('Bearer abcdefgh12345678'))
  })

  test('masks an email in a string name', () => {
    const error = new Error('x')
    error.name = 'alice@example.com'

    expect(redact(error).name).not.toContain('alice@example.com')
  })

  test.each([
    ['a TypeError', () => new TypeError('x'), 'TypeError'],
    [
      'a subclass name',
      () => new ThrowingMessageError(),
      'ThrowingMessageError'
    ],
    [
      'ValidationError',
      () => Object.assign(new Error('x'), { name: 'ValidationError' }),
      'ValidationError'
    ]
  ])('keeps %s', (_, make, name) => {
    expect(redact(make()).name).toBe(name)
  })
})
