import { expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'bun'
import { CHILD_PROCESS_TIMEOUT_MS } from '../_helpers/child-process'
import { isElysia2 } from '../_helpers/elysia'

const packageRoot = path.join(import.meta.dir, '..', '..')
const distReady = existsSync(path.join(packageRoot, 'dist', 'index.js'))

/**
 * Elysia 1.x reads the text of each hook. It awaits a hook on every request
 * when a call follows `return` there, and a minifier moves the statements
 * before a `return` behind it. It also sets up each context field that a hook
 * names. So this reads the hooks of the build, in a process of its own to keep
 * the build out of the coverage report.
 */
const script = `
  import { Elysia } from 'elysia'
  import { logixlysia } from './dist/index.js'
  const readsAsAsync = /(?:return|=>)\\s?\\S+\\(|a(?:sync|wait)/
  const plugin = logixlysia({ config: { requestId: true, transports: [] } })
  const awaited = ['request', 'transform', 'afterHandle', 'error', 'afterResponse']
    .flatMap(name => plugin.event[name].map((hook, index) => [name, index, hook]))
    .filter(([, , { fn }]) => readsAsAsync.test(String(fn)))
    .map(([name, index]) => name + ' ' + index)
  const { inference } = new Elysia().use(plugin)
  const asked = Object.keys(inference).filter(name => inference[name])
  console.log(JSON.stringify({ asked, awaited }))
`

const node = Bun.which('node')

// Bun prints a function anew, with spaces. Node gives the text in the file.
test
  .skipIf(!distReady || isElysia2)
  .each([
    ['Bun', [process.execPath]],
    ...(node ? [['Node', [node, '--input-type=module']] as const] : [])
  ])(
  'the build makes Elysia do no more for a request than it needs, %s',
  (_runtime, command) => {
    const { stderr, stdout } = spawnSync([...command, '-e', script], {
      cwd: packageRoot
    })
    expect(stderr.toString()).toBe('')
    expect(JSON.parse(stdout.toString())).toEqual({
      asked: ['set', 'route'],
      awaited: []
    })
  },
  CHILD_PROCESS_TIMEOUT_MS
)
