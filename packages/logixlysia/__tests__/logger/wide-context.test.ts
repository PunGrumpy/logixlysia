import { expect, test } from 'bun:test'
import path from 'node:path'
import { CHILD_PROCESS_TIMEOUT_MS } from '../_helpers/child-process'
import { runScript } from '../_helpers/run-script'

const packageRoot = path.join(import.meta.dir, '..', '..')

// On the stack Bun starts with, one call takes some 600,000 arguments, and a
// tree of that many lines takes seconds to print. This stack takes 16,000.
const SMALL_STACK = { BUN_JSC_maxPerThreadStackUsage: String(256 * 1024) }

const script = `
  import { createLogger } from './src/logger'

  const fitsInOneCall = count => {
    try {
      Math.max(...Array(count).keys())
      return true
    } catch {
      return false
    }
  }
  let wide = 1024
  while (fitsInOneCall(wide)) {
    wide *= 2
  }

  // A context with so many fields on each level, and the tree it has to print.
  const build = ([width, ...below], prefix = '') => {
    const context = {}
    const tree = []
    for (let i = 0; i < width; i += 1) {
      const key = prefix + 'k' + i
      if (below.length > 0 && i === Math.floor(width / 2)) {
        const nested = build(below, key + '.')
        context['k' + i] = nested.context
        tree.push(nested.tree)
      } else {
        context['k' + i] = i
        tree.push(key + '  ' + i)
      }
    }
    return { context, tree: tree.flat() }
  }

  let printed = ''
  console.info = console.error = line => {
    printed = line
  }
  const { info } = createLogger({
    config: { contextDepth: 3, disableFileLogging: true, useColors: false }
  })
  const lost = []
  for (const widths of [[wide], [1, wide], [wide, 1, wide]]) {
    const { context, tree } = build(widths)
    printed = ''
    info(new Request('http://localhost/'), 'hi', context)
    const fields = printed.split('\\n').slice(1).map(line => line.slice(5))
    if (fields.join() !== tree.join()) {
      lost.push({ printed: printed.slice(0, 120), widths: widths.join(' > ') })
    }
  }
  console.log(JSON.stringify(lost))
`

test(
  'a context prints its line and every field, however many it has',
  async () => {
    const { stderr, stdout } = await runScript(script, {
      cwd: packageRoot,
      env: { ...process.env, ...SMALL_STACK }
    })

    expect(stderr).toBe('')
    expect(JSON.parse(stdout)).toEqual([])
  },
  CHILD_PROCESS_TIMEOUT_MS
)
