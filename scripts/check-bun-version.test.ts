import { describe, expect, test } from 'bun:test'
import { bunVersionWarning } from './check-bun-version'

describe('bunVersionWarning', () => {
  test('is silent when the running Bun is the pinned one', () => {
    expect(bunVersionWarning('bun@1.3.14', '1.3.14')).toBeUndefined()
  })

  test('names both versions and the command for the pinned one', () => {
    const warning = bunVersionWarning('bun@1.3.14', '1.4.5')
    expect(warning).toContain('1.3.14')
    expect(warning).toContain('1.4.5')
    expect(warning).toContain('bunx bun@1.3.14 run check')
  })

  test('is silent without a packageManager field', () => {
    expect(bunVersionWarning(undefined, '1.4.5')).toBeUndefined()
  })

  test('is silent when the package manager is not Bun', () => {
    expect(bunVersionWarning('pnpm@9.0.0', '1.4.5')).toBeUndefined()
  })

  test('ignores a hash after the pinned version', () => {
    expect(bunVersionWarning('bun@1.3.14+sha512.abc', '1.3.14')).toBeUndefined()
  })
})
