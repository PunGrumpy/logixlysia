import { describe, expect, test } from 'bun:test'
import { resolveOptions } from '../../src/config/resolve-options'

describe('enricher validation at startup', () => {
  test('rejects a non-array value', () => {
    expect(() =>
      resolveOptions({ config: { enrichers: 'geo' as never } })
    ).toThrow('enrichers must be an array')
  })

  test('rejects a null entry after a function', () => {
    expect(() =>
      resolveOptions({ config: { enrichers: [() => ({}), null] as never } })
    ).toThrow(
      'enrichers[1] must be a function or an object with request or response functions'
    )
  })

  test('rejects a numeric entry', () => {
    expect(() =>
      resolveOptions({ config: { enrichers: [42] as never } })
    ).toThrow('enrichers[0] must be a function')
  })

  test('rejects a non-function request phase', () => {
    expect(() =>
      resolveOptions({ config: { enrichers: [{ request: 'x' }] as never } })
    ).toThrow('enrichers[0].request must be a function')
  })

  test('rejects a non-function response phase', () => {
    expect(() =>
      resolveOptions({ config: { enrichers: [{ response: 1 }] as never } })
    ).toThrow('enrichers[0].response must be a function')
  })

  test('names a null request phase', () => {
    expect(() =>
      resolveOptions({ config: { enrichers: [{ request: null }] as never } })
    ).toThrow('enrichers[0].request must be a function, got null')
  })

  test('names a null response phase', () => {
    expect(() =>
      resolveOptions({ config: { enrichers: [{ response: null }] as never } })
    ).toThrow('enrichers[0].response must be a function, got null')
  })

  test('accepts valid enrichers', () => {
    const cases = [
      undefined,
      [],
      [() => {}],
      [{ request: () => {} }],
      [{ response: () => {} }],
      [{}]
    ]
    for (const enrichers of cases) {
      expect(() =>
        resolveOptions({ config: { enrichers: enrichers as never } })
      ).not.toThrow()
    }
  })
})
