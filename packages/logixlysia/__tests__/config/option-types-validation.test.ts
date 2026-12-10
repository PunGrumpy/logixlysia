import { describe, expect, test } from 'bun:test'
import { logixlysia } from '../../src'
import type { Options } from '../../src/interfaces'

const expectTypeError = (options: Options, message: string): void => {
  const create = () => logixlysia(options)
  expect(create).toThrow(TypeError)
  expect(create).toThrow(message)
}

describe('option types checked when the plugin is created', () => {
  test.each([
    ['true', 'string'],
    [1, 'number'],
    [null, 'null']
  ])('rejects autoRedact %p', (value, type) => {
    expectTypeError(
      { config: { autoRedact: value as never } },
      `logixlysia: invalid autoRedact config — must be a boolean, got ${type}`
    )
  })

  test.each([
    ['false', 'string'],
    [0, 'number']
  ])('rejects useAsyncLocalStorage %p', (value, type) => {
    expectTypeError(
      { config: { useAsyncLocalStorage: value as never } },
      `logixlysia: invalid useAsyncLocalStorage config — must be a boolean, got ${type}`
    )
  })

  test.each([
    ['log', 'string'],
    [{}, 'object']
  ])('rejects onError %p', (value, type) => {
    expectTypeError(
      { config: { onError: value as never } },
      `logixlysia: invalid onError config — must be a function, got ${type}`
    )
  })

  test.each([
    [42, 'number'],
    [{}, 'object']
  ])('rejects logFilePath %p', (value, type) => {
    expectTypeError(
      { config: { logFilePath: value as never } },
      `logixlysia: invalid logFilePath config — must be a string, got ${type}`
    )
  })

  test('rejects a string autoRedact when a preset is used', () => {
    expectTypeError(
      { config: { autoRedact: 'true' as never }, preset: 'prod' },
      'logixlysia: invalid autoRedact config — must be a boolean, got string'
    )
  })

  test.each([
    ['yes', 'string'],
    [5, 'number'],
    [null, 'null']
  ])('rejects timestamp %p', (value, type) => {
    expect(() => logixlysia({ config: { timestamp: value as never } })).toThrow(
      `logixlysia: invalid formatting config — timestamp must be an object, got ${type}`
    )
  })

  test('rejects a timestamp.translateTime that is not a string', () => {
    expect(() =>
      logixlysia({ config: { timestamp: { translateTime: true as never } } })
    ).toThrow(
      'logixlysia: invalid formatting config — timestamp.translateTime must be a string, got boolean'
    )
  })

  test('accepts a timestamp pattern and no timestamp at all', () => {
    expect(() =>
      logixlysia({ config: { timestamp: { translateTime: 'HH:MM:ss' } } })
    ).not.toThrow()
    expect(() => logixlysia({ config: { timestamp: {} } })).not.toThrow()
    expect(() => logixlysia({ config: {} })).not.toThrow()
  })

  test('accepts valid values', () => {
    expect(() =>
      logixlysia({
        config: {
          autoRedact: false,
          logFilePath: 'logs/app.log',
          onError: () => {},
          useAsyncLocalStorage: false
        }
      })
    ).not.toThrow()
    expect(() =>
      logixlysia({ config: { autoRedact: true, useAsyncLocalStorage: true } })
    ).not.toThrow()
  })

  test('accepts the four options left undefined', () => {
    expect(() =>
      logixlysia({
        config: {
          autoRedact: undefined,
          logFilePath: undefined,
          onError: undefined,
          useAsyncLocalStorage: undefined
        }
      })
    ).not.toThrow()
  })

  test.each(['prod', 'json'] as const)('accepts preset %p', preset => {
    expect(() => logixlysia({ preset })).not.toThrow()
  })
})
