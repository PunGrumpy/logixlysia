import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createLogger } from '../../src/logger'
import { spyConsole } from '../_helpers/console'

const request = new Request('http://localhost/')

let spy: ReturnType<typeof spyConsole>
beforeEach(() => {
  spy = spyConsole()
})
afterEach(() => {
  spy.restore()
})

/** The rows under the line that `log.info` prints for `context`. */
const rowsOf = (
  context: Record<string, unknown>,
  config: Record<string, unknown> = {}
): string[] => {
  createLogger({
    config: { disableFileLogging: true, useColors: false, ...config }
  }).info(request, 'note', context)
  const [printed] = spy.spies.info.mock.calls.at(-1) as unknown as [string]
  return printed
    .split('\n')
    .slice(1)
    .map(line => line.slice(5))
}

class User {
  id = 1
  passwordHash = '$2b$10$hidden'

  toJSON() {
    return { id: this.id }
  }
}

describe('the context tree of the text console', () => {
  test.each([
    ['a Map', new Map([['a', 1]]), '{"a":1}'],
    ['an empty Map', new Map(), '{}'],
    ['a Set', new Set([1, 2]), '[1,2]'],
    ['a URL', new URL('http://a.b/c'), '"http://a.b/c"'],
    ['Headers', new Headers({ a: 'b' }), '{"a":"b"}'],
    ['URLSearchParams', new URLSearchParams('a=1'), '{"a":"1"}'],
    ['a RegExp', /x/u, '{}'],
    ['an empty object', {}, '{}'],
    ['a boxed number', new Object(4), '4']
  ])('has a row for %s', (_, value, printed) => {
    expect(rowsOf({ value })).toEqual([`value  ${printed}`])
  })

  test.each([
    ['a boxed string', new Object('hey'), '"hey"'],
    [
      'a Buffer',
      Buffer.from('hi'),
      JSON.stringify({ data: [104, 105], type: 'Buffer' }, ['type', 'data'])
    ],
    ['a typed array', new Uint8Array(2), '{"0":0,"1":0}']
  ])('has one row for %s, not one per unit', (_, value, printed) => {
    expect(rowsOf({ value })).toEqual([`value  ${printed}`])
  })

  test('shows of a class what its toJSON returns, as the JSON sinks do', () => {
    for (const autoRedact of [false, true]) {
      const rows = rowsOf({ user: new User() }, { autoRedact }).join('\n')
      expect(rows).toContain('id')
      expect(rows).not.toContain('hidden')
    }
  })

  test('still has a row per field of an object, whatever its prototype', () => {
    const at = Object.assign(Object.create({ kind: 'point' }), {
      x: 1,
      y: { z: 2 }
    })
    expect(rowsOf({ at, plain: { a: { b: 1 } } })).toEqual([
      'at.x  1',
      'at.y  {"z":2}',
      'plain.a  {"b":1}'
    ])
  })
})
