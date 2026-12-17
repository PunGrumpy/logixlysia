import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { resolveOptions } from '../../src/config/resolve-options'
import type { Options } from '../../src/interfaces'
import { spyConsole } from '../_helpers/console'

const NO_EFFECT_WARNING =
  'logixlysia: redactKeys has no effect without autoRedact: true'

const warningsFrom = async (
  config: Options['config']
): Promise<unknown[][]> => {
  const { spies, restore } = spyConsole(['warn'])
  try {
    const app = new Elysia()
      .use(logixlysia({ config: { disableFileLogging: true, ...config } }))
      .get('/', () => 'ok')
    await app.handle(new Request('http://localhost/'))
    await app.handle(new Request('http://localhost/'))
    return spies.warn.mock.calls
  } finally {
    restore()
  }
}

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

  for (const preset of [undefined, 'prod'] as const) {
    for (const empty of ['', '  ']) {
      test(`rejects an empty redactKeys entry ${JSON.stringify(empty)} with preset ${preset}`, () => {
        expect(() =>
          resolveOptions({ config: { redactKeys: ['ssn', empty] }, preset })
        ).toThrow(
          'logixlysia: invalid redactKeys config — redactKeys[1] is empty'
        )
        expect(() =>
          logixlysia({ config: { redactKeys: ['ssn', empty] }, preset })
        ).toThrow(
          'logixlysia: invalid redactKeys config — redactKeys[1] is empty'
        )
      })
    }
  }

  test('warns once per plugin when redactKeys is set without autoRedact', async () => {
    expect(await warningsFrom({ redactKeys: ['customerSsn'] })).toEqual([
      [NO_EFFECT_WARNING]
    ])
  })

  test('does not warn when autoRedact is on', async () => {
    expect(
      await warningsFrom({ autoRedact: true, redactKeys: ['customerSsn'] })
    ).toEqual([])
  })

  test('does not warn for an empty redactKeys list', async () => {
    expect(await warningsFrom({ redactKeys: [] })).toEqual([])
  })

  test('warns once that an entry written as a path is a key name', async () => {
    expect(
      await warningsFrom({ autoRedact: true, redactKeys: ['context.userId'] })
    ).toEqual([
      [
        'logixlysia: redactKeys[0] "context.userId" is a key name, not a path; use "userId"'
      ]
    ])
  })

  test('does not warn for a key that holds a dot or no dot', async () => {
    expect(
      await warningsFrom({
        autoRedact: true,
        redactKeys: ['user.email', 'userId']
      })
    ).toEqual([])
  })

  test('warns only that redactKeys has no effect when autoRedact is off', async () => {
    expect(await warningsFrom({ redactKeys: ['context.userId'] })).toEqual([
      [NO_EFFECT_WARNING]
    ])
  })
})
