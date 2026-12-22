import { expect, test } from 'bun:test'
import { compileGlob } from '../../src/sampling/glob'

const PATTERN_PARTS = ['a', 'b', '-', '.', '/', '/', '?', '*', '**', '/**', '+']
const PATH_PARTS = ['a', 'b', '-', '.', '/', '/', '+', '\u{1F600}']
const SPECIALS = /[.+^${}()|[\]\\]/gu

/** What each glob means, as the backtracking RegExp the library once used. */
const reference = (glob: string): RegExp => {
  const covers = glob.endsWith('/**')
  const body = covers ? glob.slice(0, -3) : glob
  const source = body
    .replaceAll(SPECIALS, String.raw`\$&`)
    .replaceAll('?', '[^/]')
    .replaceAll(/\*\*|\*/gu, star => (star === '**' ? '.*' : '[^/]*'))
  return new RegExp(`^${source}${covers ? '(?:/.*)?' : ''}$`, 'u')
}

/** Numbers in [0, below), the same for every run. */
const seededInts = (seed: number): ((below: number) => number) => {
  let state = seed
  return below => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) % 2 ** 32
    return Math.floor((Math.abs(state) / 2 ** 32) * below)
  }
}

const compiled = (glob: string): ReturnType<typeof compileGlob> | undefined => {
  try {
    return compileGlob(glob)
  } catch {
    // Rejected patterns never match anything.
  }
}

test('answers as the RegExp did for 20,000 seeded globs and paths', () => {
  const int = seededInts(20_261_222)
  const text = (parts: readonly string[], most: number): string =>
    Array.from({ length: int(most + 1) }, () => parts[int(parts.length)]).join(
      ''
    )
  const wrong: string[] = []
  let compared = 0
  let matched = 0
  while (compared < 20_000) {
    const glob = text(PATTERN_PARTS, 7)
    const matcher = compiled(glob)
    if (matcher === undefined) {
      continue
    }
    const expected = reference(glob)
    for (let round = 0; round < 4; round += 1) {
      const path = text(PATH_PARTS, 8)
      const answer = matcher.test(path)
      compared += 1
      matched += answer ? 1 : 0
      if (answer !== expected.test(path)) {
        wrong.push(`${glob} against ${path}`)
      }
    }
  }
  expect(wrong).toEqual([])
  expect(matched).toBeGreaterThan(500)
})
