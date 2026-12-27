import { describe, expect, test } from 'bun:test'
import { HttpError } from '../../src/interfaces'
import { stringifyForLog } from '../../src/utils/json'

describe('stringifyForLog', () => {
  test('writes a BigInt as its decimal string', () => {
    expect(stringifyForLog({ id: 10n })).toBe('{"id":"10"}')
  })

  test('writes BigInts nested in arrays', () => {
    expect(stringifyForLog([1n, [2n]])).toBe('["1",["2"]]')
  })

  test('replaces a reference to an ancestor with "[Circular]"', () => {
    const node: Record<string, unknown> = {}
    node.self = node
    expect(stringifyForLog(node)).toBe('{"self":"[Circular]"}')
  })

  test('writes a value shared by two siblings in full both times', () => {
    const shared = { x: 1 }
    expect(stringifyForLog({ a: shared, b: shared })).toBe(
      '{"a":{"x":1},"b":{"x":1}}'
    )
  })

  test('writes an Error as its name, message, cause and own fields', () => {
    const error = Object.assign(
      new Error('outer', { cause: new Error('inner') }),
      { code: 'E1' }
    )
    const json = stringifyForLog({ e: error })
    expect(JSON.parse(json)).toEqual({
      e: {
        cause: { message: 'inner', name: 'Error' },
        code: 'E1',
        message: 'outer',
        name: 'Error'
      }
    })
    expect(json).not.toContain('stack')
  })

  test('writes an Error whose name is a symbol without that name', () => {
    const error = Object.assign(new Error('declined'), { name: Symbol('card') })
    expect(stringifyForLog({ error })).toBe('{"error":{"message":"declined"}}')
  })

  test('writes the errors an AggregateError holds', () => {
    const failure = new AggregateError(
      [new Error('a', { cause: 'x' }), 'timed out'],
      'down'
    )
    expect(JSON.parse(stringifyForLog({ failure }))).toEqual({
      failure: {
        errors: [{ cause: 'x', message: 'a', name: 'Error' }, 'timed out'],
        message: 'down',
        name: 'AggregateError'
      }
    })
  })

  test('writes 10 of the errors an AggregateError holds, and itself once', () => {
    const failure = new AggregateError([], 'down')
    failure.errors.push(failure, ...Array.from({ length: 49 }, () => 'late'))
    const { errors } = JSON.parse(stringifyForLog(failure)) as {
      errors: unknown[]
    }
    expect(errors).toHaveLength(11)
    expect(errors[0]).toBe('[Circular]')
    expect(errors[10]).toBe('... and 40 more')
  })

  test('writes 10 errors over all the AggregateErrors of one value', () => {
    let failure: Error = new Error('leaf')
    for (let level = 1; level <= 18; level += 1) {
      failure = new AggregateError([failure, failure], `level ${level}`)
    }
    const json = stringifyForLog({ first: failure, second: failure })

    // The two roots and 10 errors.
    expect(json.match(/"message"/gu)).toHaveLength(12)
    expect(json).toContain('... and 2 more')
  })

  test('replaces only the entry of an AggregateError that cannot be read', () => {
    const errors = Object.defineProperty(['a', 'b'], 0, {
      get: () => {
        throw new Error('nope')
      }
    })
    const failure = Object.assign(new AggregateError([], 'down'), { errors })
    expect(JSON.parse(stringifyForLog({ failure }))).toEqual({
      failure: {
        errors: ['[Unserializable]', 'b'],
        message: 'down',
        name: 'AggregateError'
      }
    })
  })

  test('replaces only a value whose class cannot be read', () => {
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()

    expect(stringifyForLog({ failure: new Error('down'), proxy })).toBe(
      '{"failure":{"message":"down","name":"Error"},"proxy":"[Unserializable]"}'
    )
  })

  test('replaces only the errors that cannot be read', () => {
    const failure = Object.defineProperty(
      new AggregateError([], 'down'),
      'errors',
      {
        get: () => {
          throw new Error('nope')
        }
      }
    )
    expect(JSON.parse(stringifyForLog({ failure }))).toEqual({
      failure: {
        errors: '[Unserializable]',
        message: 'down',
        name: 'AggregateError'
      }
    })
  })

  test('writes a Map as an object and a Set as an array', () => {
    expect(
      stringifyForLog({ m: new Map([['a', 1]]), s: new Set(['x', 'y']) })
    ).toBe('{"m":{"a":1},"s":["x","y"]}')
  })

  test('keeps a toJSON result as it is', () => {
    expect(stringifyForLog(new HttpError(404, 'gone'))).toBe(
      JSON.stringify(new HttpError(404, 'gone'))
    )
  })

  test('marks a Map that contains itself as circular, and writes a shared Error twice', () => {
    const map = new Map<string, unknown>()
    map.set('self', map)
    expect(stringifyForLog(map)).toBe('{"self":"[Circular]"}')

    const shared = new Error('twice')
    const written = '{"message":"twice","name":"Error"}'
    expect(stringifyForLog({ a: shared, b: shared })).toBe(
      `{"a":${written},"b":${written}}`
    )
  })

  test('replaces a value whose toJSON throws with "[Unserializable]"', () => {
    const value = {
      toJSON: () => {
        throw new Error('nope')
      }
    }
    expect(stringifyForLog(value)).toBe('"[Unserializable]"')
  })

  test('writes plain data, dates and nesting under the depth bound as JSON does', () => {
    let nested: unknown = { at: new Date(0), list: [1, 'two', null, true] }
    for (let i = 0; i < 60; i += 1) {
      nested = { child: nested }
    }
    expect(stringifyForLog(nested)).toBe(JSON.stringify(nested))
  })

  test('replaces only the value whose getter throws', () => {
    const value = {
      get broken(): never {
        throw new Error('nope')
      }
    }
    expect(stringifyForLog({ value })).toBe(
      '{"value":{"broken":"[Unserializable]"}}'
    )
  })

  const bad = {
    toJSON: () => {
      throw new Error('nope')
    }
  }

  test.each(['body', 'message', 'name', 'cause'])(
    'replaces only the %s of an Error when its getter throws',
    field => {
      const error = Object.assign(new TypeError('declined'), { code: 'E1' })
      const read = {
        ...error,
        cause: 'bank',
        message: 'declined',
        name: 'TypeError'
      }
      error.cause = 'bank'
      Object.defineProperty(error, field, {
        enumerable: true,
        get() {
          throw new Error('gone')
        }
      })
      expect(JSON.parse(stringifyForLog({ order: { error } }))).toEqual({
        order: { error: { ...read, [field]: '[Unserializable]' } }
      })
    }
  )

  test('replaces only the child whose toJSON throws', () => {
    expect(stringifyForLog({ bad, ok: 1 })).toBe(
      '{"bad":"[Unserializable]","ok":1}'
    )
  })

  test('replaces a failing value at any depth and in arrays', () => {
    expect(stringifyForLog({ a: { b: [1, bad, 3] }, c: 'x' })).toBe(
      '{"a":{"b":[1,"[Unserializable]",3]},"c":"x"}'
    )
  })

  test('keeps the siblings of a value that fails inside an Error, Map and Set', () => {
    const error = Object.assign(new Error('e'), { detail: bad })
    expect(
      stringifyForLog({
        e: error,
        m: new Map([['k', bad]]),
        n: 1n,
        s: new Set([bad])
      })
    ).toBe(
      '{"e":{"detail":"[Unserializable]","message":"e","name":"Error"},"m":{"k":"[Unserializable]"},"n":"1","s":["[Unserializable]"]}'
    )
  })

  test('writes a boxed primitive as its value next to an Error or a failing value', () => {
    const boxes = {
      b: new Object(false),
      n: new Object(1),
      s: new Object('s'),
      x: new Object(1n)
    }
    expect(stringifyForLog({ ...boxes, e: new Error('e') })).toBe(
      '{"b":false,"n":1,"s":"s","x":"1","e":{"message":"e","name":"Error"}}'
    )
    expect(stringifyForLog({ ...boxes, bad })).toBe(
      '{"b":false,"n":1,"s":"s","x":"1","bad":"[Unserializable]"}'
    )
  })

  test('writes a box with its own toString or valueOf as JSON does, next to an Error or not', () => {
    const masked = Object.assign(new Object('hunter2'), {
      toString: () => '***'
    })
    const shifted = Object.assign(new Object(5), { valueOf: () => 7 })
    const alone = stringifyForLog({ n: shifted, s: masked })
    expect(alone).toBe(JSON.stringify({ n: shifted, s: masked }))
    expect(alone).toBe('{"n":7,"s":"***"}')
    expect(stringifyForLog({ n: shifted, s: masked, e: new Error('e') })).toBe(
      '{"n":7,"s":"***","e":{"message":"e","name":"Error"}}'
    )
  })

  test('replaces a box whose toString throws with "[Unserializable]"', () => {
    const broken = Object.assign(new Object('hunter2'), {
      toString: () => {
        throw new Error('no')
      }
    })
    expect(stringifyForLog({ ok: 1, s: broken })).toBe(
      '{"ok":1,"s":"[Unserializable]"}'
    )
    expect(stringifyForLog({ ok: 1, s: broken, e: new Error('e') })).toBe(
      '{"ok":1,"s":"[Unserializable]","e":{"message":"e","name":"Error"}}'
    )
  })

  test('writes an object whose tag cannot be read next to an Error', () => {
    const tagThrows = {
      get [Symbol.toStringTag](): string {
        throw new Error('no tag')
      },
      v: 1
    }
    expect(stringifyForLog({ e: new Error('e'), t: tagThrows })).toBe(
      '{"e":{"message":"e","name":"Error"},"t":{"v":1}}'
    )
  })

  test('calls toJSON as JSON does', () => {
    const value = {
      at: {
        toJSON: (key: string) => ({ key, toJSON: () => 'never' })
      }
    }
    expect(stringifyForLog(value)).toBe(JSON.stringify(value))
    expect(stringifyForLog(value)).toBe('{"at":{"key":"at"}}')

    const dates = { list: [new Date(0)], when: new Date(0) }
    expect(stringifyForLog({ ...dates, n: 1n })).toBe(
      JSON.stringify({ ...dates, n: '1' })
    )
  })

  test('returns an empty string when there is nothing to write', () => {
    const nothing: unknown = undefined
    expect(stringifyForLog(nothing)).toBe('')
  })

  test('bounds the depth and stays fast on deep input', () => {
    let deep: unknown = 'leaf'
    for (let i = 0; i < 40_000; i += 1) {
      deep = [deep]
    }
    const start = performance.now()
    const json = stringifyForLog(deep)
    expect(performance.now() - start).toBeLessThan(500)
    expect(json).toContain('[Depth]')
  })
})
