import { describe, expect, test } from 'bun:test'
import { resolveOptions } from '../../src/config/resolve-options'
import type { Transport } from '../../src/interfaces'

class CountingTransport {
  count = 0

  log() {
    this.count += 1
  }
}

const callableTransport = Object.assign(() => {}, { log: () => {} })

describe('transport validation at startup', () => {
  test('rejects a non-function waitUntil', () => {
    expect(() =>
      resolveOptions({ config: { waitUntil: 'yes' as never } })
    ).toThrow('waitUntil must be a function, got string')
  })

  test('names a null waitUntil', () => {
    expect(() =>
      resolveOptions({ config: { waitUntil: null as never } })
    ).toThrow('waitUntil must be a function, got null')
  })

  test('rejects a string in place of a transport array', () => {
    expect(() =>
      resolveOptions({
        config: { transports: 'stdout' as unknown as Transport[] }
      })
    ).toThrow('transports must be an array')
  })

  test('rejects an entry without log', () => {
    expect(() =>
      resolveOptions({ config: { transports: [{} as Transport] } })
    ).toThrow('transports[0].log must be a function')
  })

  test('identifies a null entry after a valid transport', () => {
    expect(() =>
      resolveOptions({
        config: { transports: [{ log: () => {} }, null as never] }
      })
    ).toThrow('transports[1].log must be a function')
  })

  test('rejects a non-callable log', () => {
    expect(() =>
      resolveOptions({ config: { transports: [{ log: 'x' as never }] } })
    ).toThrow('transports[0].log must be a function')
  })

  const validCases = [
    { name: 'undefined', transports: undefined },
    { name: 'an empty array', transports: [] },
    { name: 'an object with a log function', transports: [{ log: () => {} }] },
    { name: 'an inherited log method', transports: [new CountingTransport()] },
    {
      name: 'a function that carries a log method',
      transports: [callableTransport]
    }
  ]
  test.each(validCases)('accepts $name', ({ transports }) => {
    expect(() => resolveOptions({ config: { transports } })).not.toThrow()
  })

  test('still reports an invalid minLevel on an otherwise valid transport', () => {
    expect(() =>
      resolveOptions({
        config: { transports: [{ log: () => {}, minLevel: 'LOUD' as never }] }
      })
    ).toThrow(
      'transports[0].minLevel must be DEBUG, INFO, WARNING or ERROR, got LOUD'
    )
  })
})
