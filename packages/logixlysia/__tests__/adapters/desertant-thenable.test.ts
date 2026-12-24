import { describe, expect, test } from 'bun:test'
import { withRedaction } from '../../src/desertant'
import type { NeuralRedactor } from '../../src/desertant'
import { createMemoryTransport } from '../../src/testing'
import { runScript } from '../_helpers/run-script'
import { seededRandom } from '../_helpers/seeded'
import type { Seeded } from '../_helpers/seeded'

const SEEDS = 300
const EMAIL = ['ada', 'example.com'].join('@')

const model: NeuralRedactor = {
  redaction: text =>
    Promise.resolve({ redactedText: text.replaceAll(EMAIL, '[EMAIL]') })
}

/** A String object, which JSON writes as the text its `toString` returns. */
class Text extends String {}

const giveUp = async (): Promise<boolean> => {
  await Bun.sleep(1000)
  return false
}

const addMethod = <T extends object>(
  target: T,
  name: string,
  method: (...args: never[]) => unknown
): T => {
  Object.defineProperty(target, name, { enumerable: true, value: method })
  return target
}

/**
 * A value that a log call can hold. In some places it has a query that nobody
 * awaited: an object that runs when something calls its `then`.
 */
const createValue = (
  random: Seeded,
  run: (done: (row: unknown) => void) => void,
  depth: number
): unknown => {
  const next = (): unknown => createValue(random, run, depth - 1)
  const query = (target: object): object => addMethod(target, 'then', run)
  const leaves = [
    () => `mail ${EMAIL}`,
    () => random.upTo(100),
    () => query({ to: EMAIL }),
    () => query([EMAIL]),
    () => query(new Error(EMAIL)),
    () => query(() => EMAIL),
    () => Object.assign(Object.create(query({})) as object, { to: EMAIL })
  ]
  const branches = [
    () => ({ a: next(), b: next() }),
    () => [next(), next()],
    () => new Map([['row', next()]]),
    () => new Set([next()]),
    () => ({ toJSON: next }),
    () => Object.assign(new Error(EMAIL), { cause: next(), query: next() })
  ]
  return random.pick(depth === 0 ? leaves : [...leaves, ...branches])()
}

const runSeed = async (seed: number): Promise<string | undefined> => {
  const random = seededRandom(seed)
  let runs = 0
  const run = (done: (row: unknown) => void): void => {
    runs += 1
    // Every second query never answers, and whoever waits for it hangs.
    if (seed % 2 === 0) {
      done({ email: EMAIL })
    }
  }
  const memory = createMemoryTransport()
  const transport = withRedaction(memory, model)

  transport.log('INFO', 'found', {
    first: createValue(random, run, 3),
    second: createValue(random, run, 3)
  })
  const flush = async (): Promise<boolean> => {
    await transport.flush()
    return true
  }
  const flushed = await Promise.race([flush(), giveUp()])

  const sent = JSON.stringify(memory.records.map(({ meta }) => meta))
  return flushed && runs === 0 && !sent.includes(EMAIL)
    ? undefined
    : `seed ${seed}: ran ${runs} queries and delivered ${sent}`
}

describe('withRedaction() and unusual values', () => {
  test(`a query in meta does not run, and what is in it is masked (${SEEDS} seeds)`, async () => {
    const results = await Promise.all(
      Array.from({ length: SEEDS }, (_, seed) => runSeed(seed))
    )

    expect(results.filter(Boolean)).toEqual([])
  })

  test('the meta itself can be such a query', async () => {
    const memory = createMemoryTransport()
    const transport = withRedaction(memory, model)

    transport.log(
      'INFO',
      'found',
      addMethod({ to: EMAIL }, 'then', (done: (row: unknown) => void) =>
        done({ email: EMAIL })
      )
    )
    await transport.flush()

    expect(JSON.stringify(memory.records[0]?.meta)).toBe('{"to":"[EMAIL]"}')
  })

  test('the text of a String object is what its own toString returns', async () => {
    const memory = createMemoryTransport()
    const transport = withRedaction(memory, model)
    const masked = addMethod(new Text(EMAIL), 'toString', () => '***')

    transport.log('INFO', 'found', { masked, plain: new Text(EMAIL) })
    await transport.flush()

    expect(memory.records[0]?.meta).toEqual({ masked: '***', plain: '[EMAIL]' })
  })

  test('the cause of an error named by a symbol goes to the model once', async () => {
    const texts: string[] = []
    const transport = withRedaction(createMemoryTransport(), {
      redaction: text => {
        texts.push(text)
        return Promise.resolve({ redactedText: text })
      }
    })

    transport.log('INFO', 'failed', {
      error: Object.assign(new Error('declined'), {
        cause: 'no money',
        name: Symbol('declined')
      })
    })
    await transport.flush()

    expect(texts.toSorted()).toEqual(['declined', 'failed', 'no money'])
  })

  test('a promise for a model that rejects before the first record ends nothing', async () => {
    const { exitCode, stdout, stderr } = await runScript(
      `
        const { withRedaction } = await import('./src/desertant.ts')
        const dropped = []
        const transport = withRedaction(
          { log: () => {} },
          Promise.reject(new Error('download failed')),
          { onDropped: info => dropped.push(info), onError: error => console.log(error.message) }
        )
        await Bun.sleep(20)
        transport.log('INFO', 'one')
        await transport.flush()
        console.log(JSON.stringify(dropped))
      `,
      { cwd: `${import.meta.dir}/../..` }
    )

    expect({ exitCode, stderr, stdout: stdout.trim().split('\n') }).toEqual({
      exitCode: 0,
      stderr: '',
      stdout: ['download failed', '[{"count":1,"reason":"redaction-failed"}]']
    })
  })
})
