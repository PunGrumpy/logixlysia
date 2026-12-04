import { describe, expect, test } from 'bun:test'
import { resolveOptions } from '../../src/config/resolve-options'

describe('redactKeys and customLogFormat validation at startup', () => {
  test('rejects a string in place of a redactKeys array', () => {
    expect(() =>
      resolveOptions({ config: { redactKeys: 'customerRef' as never } })
    ).toThrow(
      'logixlysia: invalid redactKeys config — must be an array of strings, got string'
    )
  })

  test('rejects a numeric redactKeys entry', () => {
    expect(() =>
      resolveOptions({ config: { redactKeys: [1 as never] } })
    ).toThrow(
      'logixlysia: invalid redactKeys config — redactKeys[0] must be a string, got number'
    )
  })

  test('identifies a null redactKeys entry after a valid key', () => {
    expect(() =>
      resolveOptions({ config: { redactKeys: ['ok', null as never] } })
    ).toThrow(
      'logixlysia: invalid redactKeys config — redactKeys[1] must be a string, got null'
    )
  })

  test('rejects null in place of a redactKeys array', () => {
    expect(() =>
      resolveOptions({ config: { redactKeys: null as never } })
    ).toThrow(
      'logixlysia: invalid redactKeys config — must be an array of strings, got null'
    )
  })

  test('accepts an empty redactKeys array', () => {
    expect(() => resolveOptions({ config: { redactKeys: [] } })).not.toThrow()
  })

  test('accepts a redactKeys array of strings', () => {
    expect(() =>
      resolveOptions({ config: { redactKeys: ['customerRef'] } })
    ).not.toThrow()
  })

  test('accepts absent redactKeys', () => {
    expect(() => resolveOptions({ config: {} })).not.toThrow()
  })

  test('rejects a numeric customLogFormat', () => {
    expect(() =>
      resolveOptions({ config: { customLogFormat: 5 as never } })
    ).toThrow('customLogFormat must be a string, got number')
  })

  test('rejects a null customLogFormat', () => {
    expect(() =>
      resolveOptions({ config: { customLogFormat: null as never } })
    ).toThrow('customLogFormat must be a string, got null')
  })

  test('accepts a string customLogFormat', () => {
    expect(() =>
      resolveOptions({ config: { customLogFormat: '{method} {pathname}' } })
    ).not.toThrow()
  })

  test('accepts absent customLogFormat', () => {
    expect(() => resolveOptions({ config: {} })).not.toThrow()
  })

  test('rejects invalid redactKeys when a preset is used', () => {
    expect(() =>
      resolveOptions({ config: { redactKeys: 'x' as never }, preset: 'prod' })
    ).toThrow(
      'logixlysia: invalid redactKeys config — must be an array of strings, got string'
    )
  })
})
