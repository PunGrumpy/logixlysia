import { describe, expect, test } from 'bun:test'
import { resolveOptions } from '../../src/config/resolve-options'

describe('request id generator validation at startup', () => {
  test('rejects a non-function generator without a header', () => {
    expect(() =>
      resolveOptions({ config: { requestId: { generator: 'uuid' as never } } })
    ).toThrow('requestId config — generator must be a function, got string')
  })

  test('rejects a non-function generator with a header', () => {
    expect(() =>
      resolveOptions({
        config: { requestId: { generator: 'uuid' as never, header: 'X-Trace' } }
      })
    ).toThrow('requestId config — generator must be a function, got string')
  })

  test('names a null generator', () => {
    expect(() =>
      resolveOptions({ config: { requestId: { generator: null as never } } })
    ).toThrow('requestId config — generator must be a function, got null')
  })

  test('accepts valid request id options', () => {
    const cases = [
      true,
      { generator: () => 'a' },
      { header: 'X-Trace' },
      { enabled: false }
    ]
    for (const requestId of cases) {
      expect(() => resolveOptions({ config: { requestId } })).not.toThrow()
    }
  })
})
