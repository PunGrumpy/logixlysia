import { heapStats } from 'bun:jsc'
import { expect, test } from 'bun:test'
import { redact } from '../../src/utils/redact'

const TEXTS = 40
const TEXT_BYTES = 1_000_000
/**
 * Under a second of work, which a busy machine stretches past Bun's default of
 * 5 seconds. Work that became much slower still fails, once it returns.
 */
const LIMIT_MS = 60_000

const heapSize = (): number => {
  Bun.gc(true)
  return heapStats().heapSize + heapStats().extraMemorySize
}

/** What stays in memory of `TEXTS` client texts, in texts. */
const textsKept = (log: (text: string, index: number) => void): number => {
  log('warm up', TEXTS)
  const before = heapSize()
  for (let index = 0; index < TEXTS; index += 1) {
    log(Buffer.alloc(TEXT_BYTES, `${index}`).toString(), index)
  }
  return (heapSize() - before) / TEXT_BYTES
}

test(
  'the name of a pair does not keep the text it was cut from',
  () => {
    const kept = textsKept((text, index) => {
      // The engine copies a short name by itself.
      redact({ error: `${text} name_number_${index}_of_the_client=1` })
    })
    expect(kept).toBeLessThan(TEXTS / 4)
  },
  LIMIT_MS
)

test(
  'the frames of a stack do not keep the message above them',
  () => {
    const kept = textsKept((text, index) => {
      const frames = `\n    at f (/srv/${'a'.repeat(index)}.ts:1:2)`
      redact({ error: `Error: ${text}${frames}` })
    })
    expect(kept).toBeLessThan(TEXTS / 4)
  },
  LIMIT_MS
)
