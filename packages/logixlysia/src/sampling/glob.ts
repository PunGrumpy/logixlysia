const REPEATED_RECURSIVE_PATTERN = /\*\*.*\*\*/u
const RECURSIVE_WILDCARD_SPLIT = /\*\*/u
const ALPHANUMERIC_PATTERN = /[a-zA-Z0-9]/u
const RECURSIVE_WILDCARD = /\*\*/gu
const SINGLE_WILDCARD = /\*/gu
const WILDCARD = /[*?]/u
const GLOB_TOKEN = /\*\*|[^]/gu
const TRAILING_RECURSIVE_WILDCARD = '/**'
const MAX_SINGLE_WILDCARDS_PER_SEGMENT = 2
const MAX_MATCHED_PATHNAME_LENGTH = 2048

const hasRepeatedRecursiveWildcards = (pattern: string): boolean => {
  if (!REPEATED_RECURSIVE_PATTERN.test(pattern)) {
    return false
  }

  const segments = pattern.split(RECURSIVE_WILDCARD_SPLIT)
  for (let i = 1; i < segments.length; i += 1) {
    const separator = segments[i]
    if (
      separator === '' ||
      (separator.length < 2 && !ALPHANUMERIC_PATTERN.test(separator))
    ) {
      return true
    }
  }

  return false
}

const hasTooManySingleWildcards = (pattern: string): boolean => {
  for (const segment of pattern.split('/')) {
    const stars = segment
      .replaceAll(RECURSIVE_WILDCARD, '')
      .match(SINGLE_WILDCARD)
    if (stars && stars.length > MAX_SINGLE_WILDCARDS_PER_SEGMENT) {
      return true
    }
  }

  return false
}

/** A compiled path glob; `test` has the shape of `RegExp.test`. */
export interface PathGlob {
  test: (pathname: string) => boolean
}

// A symbol, so that a literal character can never be read as the wildcard.
const ANY_CHAR = Symbol('?')

type GlobToken = string | typeof ANY_CHAR

/** One entry per character, with `*` and `**` as entries of their own. */
const tokenize = (pattern: string): GlobToken[] =>
  Array.from(pattern.matchAll(GLOB_TOKEN), ([token]) =>
    token === '?' ? ANY_CHAR : token
  )

/**
 * Compiles a glob to a matcher that walks every position the pattern can be at
 * together. A `RegExp` tries them one after another, and the ways two stars can
 * share a path multiply with each further star, so a client could pick a path
 * that takes seconds.
 */
export const compileGlob = (pattern: string): PathGlob => {
  if (hasRepeatedRecursiveWildcards(pattern)) {
    throw new Error(
      'Invalid glob pattern: repeated recursive wildcards (**) can cause performance issues'
    )
  }

  if (hasTooManySingleWildcards(pattern)) {
    throw new Error(
      'Invalid glob pattern: more than two single wildcards (*) in one segment can cause performance issues'
    )
  }

  // `/api/**` reads as "/api and everything under it", so the base path matches too.
  const coversBasePath = pattern.endsWith(TRAILING_RECURSIVE_WILDCARD)
  const body = coversBasePath
    ? pattern.slice(0, -TRAILING_RECURSIVE_WILDCARD.length)
    : pattern
  // Most paths differ from most globs before the first wildcard.
  const firstWildcard = body.search(WILDCARD)
  const prefix = firstWildcard === -1 ? body : body.slice(0, firstWildcard)
  const tokens = tokenize(pattern.slice(prefix.length))
  const end = tokens.length
  const baseEnd = coversBasePath ? end - 2 : end
  // The step a position was last entered in, so none is walked twice.
  const enteredAt = new Int32Array(end + 1)

  const enter = (positions: number[], position: number, step: number): void => {
    if (enteredAt[position] === step) {
      return
    }
    enteredAt[position] = step
    positions.push(position)
    if (tokens[position] === '*' || tokens[position] === '**') {
      // A star may match nothing.
      enter(positions, position + 1, step)
    }
  }

  const advance = (positions: number[], char: string, step: number) => {
    const next: number[] = []
    for (const position of positions) {
      const token = tokens[position]
      if (token === '**' || (token === '*' && char !== '/')) {
        enter(next, position, step)
      } else if (token === char || (token === ANY_CHAR && char !== '/')) {
        enter(next, position + 1, step)
      }
    }
    return next
  }

  return {
    test: pathname => {
      if (!pathname.startsWith(prefix)) {
        return false
      }
      enteredAt.fill(0)
      let step = 1
      let positions: number[] = []
      enter(positions, 0, step)
      for (const char of pathname.slice(prefix.length)) {
        step += 1
        positions = advance(positions, char, step)
        if (positions.length === 0) {
          return false
        }
        if (tokens[end - 1] === '**' && enteredAt[end] === step) {
          // Whatever follows, the last star takes it.
          return true
        }
      }
      return enteredAt[end] === step || enteredAt[baseEnd] === step
    }
  }
}

export const isMatchablePath = (pathname: string): boolean =>
  pathname.length <= MAX_MATCHED_PATHNAME_LENGTH

export const matchesAnyGlob = (
  globs: readonly PathGlob[],
  pathname: string
): boolean => globs.some(glob => glob.test(pathname))
