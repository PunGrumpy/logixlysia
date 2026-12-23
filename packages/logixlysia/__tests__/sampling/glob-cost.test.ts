import { expect, test } from 'bun:test'
import { compileGlob } from '../../src/sampling/glob'
import type { PathGlob } from '../../src/sampling/glob'

const bestOf = (glob: PathGlob, pathname: string): number => {
  let best = Number.POSITIVE_INFINITY
  for (let run = 0; run < 20; run += 1) {
    const start = performance.now()
    glob.test(pathname)
    best = Math.min(best, performance.now() - start)
  }
  return best
}

const dashes = (perSegment: number): string =>
  `/files/${'-'.repeat(perSegment)}/${'-'.repeat(perSegment)}`

// SECURITY_MODEL.md: the glob limits hold "so a request path cannot make
// matching slow". Growth is compared, not seconds, so a busy machine does not
// decide the result: four times the path must not cost sixteen times as much.
test.each([
  ['/files/*-*/*-*.png', dashes(128), dashes(512)],
  ['/**/a/**/b/**/c', '/a/b'.repeat(64), '/a/b'.repeat(256)]
])(
  '%s costs about four times as much on a path four times as long',
  (glob, short, long) => {
    const pattern = compileGlob(glob)
    bestOf(pattern, short)
    const ratio = bestOf(pattern, long) / bestOf(pattern, short)
    expect(ratio).toBeLessThan(12)
  }
)
