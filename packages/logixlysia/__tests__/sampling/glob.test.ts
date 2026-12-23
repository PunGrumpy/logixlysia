import { describe, expect, test } from 'bun:test'
import { compileGlob } from '../../src/sampling/glob'

describe('compileGlob', () => {
  test('matches a literal path exactly', () => {
    const pattern = compileGlob('/v1/users')
    expect(pattern.test('/v1/users')).toBe(true)
    expect(pattern.test('/v1/users/1')).toBe(false)
    expect(pattern.test('/api/v1/users')).toBe(false)
  })

  test('single star stays inside one segment', () => {
    const pattern = compileGlob('/v1/*')
    expect(pattern.test('/v1/users')).toBe(true)
    expect(pattern.test('/v1/')).toBe(true)
    expect(pattern.test('/v1/users/1')).toBe(false)
  })

  test('double star crosses segments', () => {
    const pattern = compileGlob('/checkout/**')
    expect(pattern.test('/checkout/')).toBe(true)
    expect(pattern.test('/checkout/cart/items')).toBe(true)
    expect(pattern.test('/checkouts')).toBe(false)
  })

  test('question mark matches one non-slash character', () => {
    const pattern = compileGlob('/v?/users')
    expect(pattern.test('/v1/users')).toBe(true)
    expect(pattern.test('/v12/users')).toBe(false)
    expect(pattern.test('//users')).toBe(false)
  })

  test('regex metacharacters in the pattern are literal', () => {
    const pattern = compileGlob('/files/report.pdf')
    expect(pattern.test('/files/report.pdf')).toBe(true)
    expect(pattern.test('/files/reportXpdf')).toBe(false)
  })

  test('an empty pattern matches only the empty string', () => {
    const pattern = compileGlob('')
    expect(pattern.test('')).toBe(true)
    expect(pattern.test('/')).toBe(false)
  })

  test('rejects adjacent recursive wildcards to prevent ReDoS', () => {
    expect(() => compileGlob('**/**')).toThrow('repeated recursive wildcards')
  })

  test('rejects nearly-adjacent recursive wildcards', () => {
    expect(() => compileGlob('**//**')).toThrow('repeated recursive wildcards')
  })

  test('rejects more than two single stars in one segment', () => {
    expect(() => compileGlob('/api/*-*-*.png')).toThrow('single wildcards')
    expect(() => compileGlob('/a/*-*/b/*-*')).not.toThrow()
  })

  // Two stars cost a few milliseconds here, and a third would cost seconds, so
  // the bound leaves room for a loaded machine and still catches the third.
  test('matches a two-star segment on a long path in bounded time', () => {
    const pattern = compileGlob('/api/*-*.png')
    const start = performance.now()
    const matched = pattern.test(`/api/${'-'.repeat(2000)}`)
    expect(matched).toBe(false)
    expect(performance.now() - start).toBeLessThan(1000)
  })

  test('allows recursive wildcards separated by meaningful paths', () => {
    const pattern = compileGlob('**/foo/**/bar')
    expect(pattern.test('a/b/foo/c/d/bar')).toBe(true)
    expect(pattern.test('/foo/x/bar')).toBe(true)
    expect(pattern.test('foo/bar')).toBe(false)
  })

  test('allows a single recursive wildcard', () => {
    const pattern = compileGlob('/api/**')
    expect(pattern.test('/api/users')).toBe(true)
    expect(pattern.test('/api/v1/users')).toBe(true)
  })

  test.each([
    ['/api/**', '/api', true],
    ['/api/**', '/api/', true],
    ['/api/**', '/api/users/1', true],
    ['/api/**', '/apix', false],
    ['/api/**', '/ap', false],
    ['/a/**/b', '/a/b', false],
    ['/a/**/b', '/a/x/b', true],
    ['/**', '/', true],
    ['/**', '/anything/at/all', true],
    ['**', '/x', true]
  ] as const)('%s against %s is %p', (glob, path, expected) => {
    expect(compileGlob(glob).test(path)).toBe(expected)
  })
})
