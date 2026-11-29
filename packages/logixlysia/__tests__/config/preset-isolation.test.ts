import { describe, expect, test } from 'bun:test'
import { resolveOptions } from '../../src/config/resolve-options'

describe('preset isolation', () => {
  test.each(['dev', 'json', 'prod'] as const)(
    'changing a resolved %s config leaves its defaults intact',
    preset => {
      const first = resolveOptions({ preset }).config
      if (!first?.pino) {
        throw new Error(`Missing config for ${preset} preset`)
      }
      const { useColors } = first
      const { prettyPrint } = first.pino
      first.useColors = !useColors
      first.pino.prettyPrint = !prettyPrint

      const second = resolveOptions({ preset }).config
      expect(second?.useColors).toBe(useColors)
      expect(second?.pino?.prettyPrint).toBe(prettyPrint)
      expect(second).not.toBe(first)
      expect(second?.pino).not.toBe(first.pino)
    }
  )

  test('disabling redaction on one prod config leaves it enabled on the next', () => {
    const first = resolveOptions({ preset: 'prod' }).config
    if (!first) {
      throw new Error('Missing config for prod preset')
    }
    first.autoRedact = false

    expect(resolveOptions({ preset: 'prod' }).config?.autoRedact).toBe(true)
  })
})
