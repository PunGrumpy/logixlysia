const REPEATED_RECURSIVE_PATTERN = /\*\*.*\*\*/u
const ALPHANUMERIC_PATTERN = /[a-zA-Z0-9]/u
const FIRST_WILDCARD = /\/\*\*$|[*?]/u
const GLOB_TOKEN = /\*\*|[^]/gu
const MAX_SINGLE_WILDCARDS_PER_SEGMENT = 2
const MAX_MATCHED_PATHNAME_LENGTH = 2048

/** A compiled path glob; `test` has the shape of `RegExp.test`. */
export interface PathGlob {
  test: (pathname: string) => boolean
}

// A symbol, so that a literal character can never be read as the wildcard.
const ANY_CHAR = Symbol('?')

/** One entry per character, with `*` and `**` as entries of their own. */
const tokenize = (pattern: string): (string | typeof ANY_CHAR)[] =>
  Array.from(pattern.matchAll(GLOB_TOKEN), ([token]) =>
    token === '?' ? ANY_CHAR : token
  )

const hasRepeatedRecursiveWildcards = (pattern: string): boolean =>
  REPEATED_RECURSIVE_PATTERN.test(pattern) &&
  pattern
    .split('**')
    .slice(1)
    .some(
      separator => separator.length < 2 && !ALPHANUMERIC_PATTERN.test(separator)
    )

const hasTooManySingleWildcards = (pattern: string): boolean =>
  pattern
    .split('/')
    .some(
      segment =>
        tokenize(segment).filter(token => token === '*').length >
        MAX_SINGLE_WILDCARDS_PER_SEGMENT
    )

/** The characters that a URL holds percent-encoded; a `%` that encodes one stays. */
const ENCODED_IN_A_URL = /%(?![\dA-Fa-f]{2})|["<>^`{}]|[^\u0021-\u007E]/gu

/**
 * Compiles a glob to a matcher that walks every position the pattern can be at
 * together. A `RegExp` tries them one after another, and the ways two stars can
 * share a path multiply with each further star, so a client could pick a path
 * that takes seconds.
 */
const compilePattern = (pattern: string): PathGlob => {
  // Most paths differ from most globs before the first wildcard.
  const [prefix] = pattern.split(FIRST_WILDCARD, 1)
  const tokens = tokenize(pattern.slice(prefix.length))
  const end = tokens.length
  // `/api/**` reads as "/api and everything under it", so the base path matches too.
  const baseEnd = pattern.endsWith('/**') ? end - 2 : end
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

/**
 * A glob is written as the route is. Elysia answers a request whose path is the
 * route as a URL encodes it, and a job keeps the name it was given, so both match.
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

  const written = compilePattern(pattern)
  const encodedPattern = pattern.replaceAll(ENCODED_IN_A_URL, char =>
    encodeURI(char.toWellFormed())
  )
  if (encodedPattern === pattern) {
    return written
  }
  const encoded = compilePattern(encodedPattern)
  return {
    test: pathname => written.test(pathname) || encoded.test(pathname)
  }
}

export const isMatchablePath = (pathname: string): boolean =>
  pathname.length <= MAX_MATCHED_PATHNAME_LENGTH

export const matchesAnyGlob = (
  globs: readonly PathGlob[],
  pathname: string
): boolean => globs.some(glob => glob.test(pathname))
