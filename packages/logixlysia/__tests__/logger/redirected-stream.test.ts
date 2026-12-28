import { afterEach, beforeEach, expect, test } from 'bun:test'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { CHILD_PROCESS_TIMEOUT_MS } from '../_helpers/child-process'
import { runOnTerminal } from '../_helpers/terminal'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

const app = path.join(import.meta.dir, 'one-line-per-level.ts')
const ENV = { TERM: 'xterm-256color' }
const ISO = String.raw`\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z`
const LONG_VALUE = `note  ${'x'.repeat(300)}`
const CUT_VALUE = `${'x'.repeat(200)}… (300 chars)`
const BUN_RED = new RegExp(
  String.raw`^\x1B\[0m\x1B\[31m(?<line>${ISO} ERROR [^\x1B]*)\x1B\[0m$`,
  'mu'
)

let dir = ''
beforeEach(async () => {
  dir = await createTempDir()
})
afterEach(async () => {
  await removeTempDir(dir)
})

/**
 * Bun 1.3 prints what `console.error` gets in red, also into a file, as long as
 * stdout is a terminal. Takes that one pair of codes off the `ERROR` line.
 */
const withoutRedOfBun = (text: string): string =>
  Bun.semver.satisfies(Bun.version, '<1.4.0')
    ? text.replace(BUN_RED, '$<line>')
    : text

/** What the terminal showed, and what the redirected stream left in a file. */
const runWith = async (
  redirect: '>' | '2>'
): Promise<{ file: string; shown: string }> => {
  const file = path.join(dir, 'out.log')
  const shown = await runOnTerminal(
    `"${process.execPath}" "${app}" ${redirect} "${file}"`,
    ENV
  )
  return { file: await readFile(file, 'utf-8'), shown }
}

test(
  'a file that only stderr goes to gets plain warnings and errors, and the terminal keeps its form',
  async () => {
    const { file: written, shown } = await runWith('2>')
    const file = withoutRedOfBun(written)

    expect(file).not.toContain('\u001B[')
    expect(file).toMatch(new RegExp(`^${ISO} WARN  GET .* retried$`, 'mu'))
    expect(file).toMatch(
      new RegExp(`^${ISO} ERROR GET .* card declined$`, 'mu')
    )
    expect(file.split(LONG_VALUE)).toHaveLength(3)

    expect(shown).toContain('\u001B[42m')
    expect(shown).not.toMatch(new RegExp(ISO, 'u'))
    expect(shown).toContain(CUT_VALUE)
  },
  CHILD_PROCESS_TIMEOUT_MS
)

test(
  'a file that only stdout goes to gets plain lines, and warnings and errors on the terminal keep its form',
  async () => {
    const { file, shown } = await runWith('>')

    expect(file).not.toContain('\u001B[')
    expect(file).toMatch(new RegExp(`^${ISO} DEBUG GET .* cache miss$`, 'mu'))
    expect(file).toMatch(new RegExp(`^${ISO} INFO  GET .* paid$`, 'mu'))
    expect(file.split(LONG_VALUE)).toHaveLength(3)

    expect(shown).toContain('\u001B[43m')
    expect(shown).toContain('\u001B[41m')
    expect(shown).not.toMatch(new RegExp(ISO, 'u'))
    expect(shown).toContain(CUT_VALUE)
  },
  CHILD_PROCESS_TIMEOUT_MS
)
