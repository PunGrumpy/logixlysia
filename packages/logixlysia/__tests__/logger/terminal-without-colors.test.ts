import { expect, test } from 'bun:test'
import path from 'node:path'
import { CHILD_PROCESS_TIMEOUT_MS } from '../_helpers/child-process'
import { runOnTerminal } from '../_helpers/terminal'

const app = path.join(import.meta.dir, 'one-line-per-level.ts')

const linesOf = (shown: string): string[] =>
  ['cache miss', 'paid', 'retried', 'card declined'].map(
    message => shown.split('\n').find(line => line.includes(message)) ?? ''
  )

test.each([
  ['TERM=dumb', { TERM: 'dumb' }, ''],
  ['FORCE_COLOR=0', { FORCE_COLOR: '0', TERM: 'xterm-256color' }, ''],
  ['--no-color', { TERM: 'xterm-256color' }, '--no-color']
])(
  'a terminal with %s shows the level of each line as a word',
  async (_name, env, flag) => {
    const shown = await runOnTerminal(
      `"${process.execPath}" "${app}" ${flag}`,
      env
    )
    const [debug, info, warning, error] = linesOf(shown)

    expect(debug).toContain(' DEBUG GET')
    expect(info).toContain(' INFO  GET')
    expect(warning).toContain(' WARN  GET')
    expect(error).toContain(' ERROR GET')
  },
  CHILD_PROCESS_TIMEOUT_MS
)

test.each([
  ['colors', { TERM: 'xterm-256color' }],
  ['an empty NO_COLOR', { NO_COLOR: '', TERM: 'xterm-256color' }]
])(
  'a terminal with %s shows the level of each line as a background',
  async (_name, env) => {
    const shown = await runOnTerminal(`"${process.execPath}" "${app}"`, env)
    const [debug, info, warning, error] = linesOf(shown)

    expect(debug).toContain('\u001B[44m')
    expect(info).toContain('\u001B[42m')
    expect(warning).toContain('\u001B[43m')
    expect(error).toContain('\u001B[41m')
  },
  CHILD_PROCESS_TIMEOUT_MS
)
