import { describe, expect, test } from 'bun:test'
import { withRedaction } from '../../src/desertant'
import type { NeuralRedactor, NeuralRedactorSource } from '../../src/desertant'
import { createMemoryTransport } from '../../src/testing'

type Load = () => Promise<NeuralRedactor>

const model: NeuralRedactor = {
  redaction: text => Promise.resolve({ redactedText: `<${text}>` })
}

/** `await` calls the `then` of such a promise, and never that of a plain one. */
class OwnPromise<T> extends Promise<T> {
  static override get [Symbol.species](): PromiseConstructor {
    return Promise
  }
}

const withField = <T extends object>(
  target: T,
  key: string,
  field: PropertyDescriptor
): T => {
  Object.defineProperty(target, key, field)
  return target
}

/** Starts to load when something calls its `then`, as a promise of `p-lazy` does. */
const lazy = <T extends object>(target: T, load: Load): T =>
  withField(target, 'then', {
    value: (...handlers: Parameters<Promise<NeuralRedactor>['then']>) =>
      load().then(...handlers)
  })

const SOURCES: [string, (load: Load) => NeuralRedactorSource][] = [
  ['a loader', load => load],
  ['a thenable', load => lazy({}, load) as Promise<NeuralRedactor>],
  ['a lazy promise', load => lazy(OwnPromise.resolve(model), load)]
]

describe('the source of withRedaction()', () => {
  test.each(SOURCES)(
    '%s loads the model once, for the first record',
    async (_label, createSource) => {
      let loads = 0
      const source = createSource(() => {
        loads += 1
        return Promise.resolve(model)
      })
      const memory = createMemoryTransport()
      const transport = withRedaction(memory, source)
      await Bun.sleep(1)
      const loadsBefore = loads

      transport.log('INFO', 'one')
      await transport.flush()
      transport.log('INFO', 'two')
      await transport.flush()

      expect({
        loads,
        loadsBefore,
        messages: memory.records.map(({ message }) => message)
      }).toEqual({ loads: 1, loadsBefore: 0, messages: ['<one>', '<two>'] })
    }
  )

  test.each([undefined, null])(
    'a model that is %p fails the record, not the app',
    async missing => {
      const dropped: unknown[] = []
      const errors: unknown[] = []
      const memory = createMemoryTransport()
      const transport = withRedaction(memory, missing as never, {
        onDropped: drop => dropped.push(drop),
        onError: error => errors.push(error)
      })

      transport.log('INFO', 'one')
      await transport.flush()

      expect(memory.records).toEqual([])
      expect(dropped).toEqual([{ count: 1, reason: 'redaction-failed' }])
      expect(errors).toEqual([expect.any(TypeError)])
    }
  )

  test('a model whose fields throw fails the record, not the app', async () => {
    const errors: unknown[] = []
    const memory = createMemoryTransport()
    const broken = withField({ ...model }, 'then', {
      get: () => {
        throw new Error('no such field')
      }
    })
    const transport = withRedaction(memory, broken, {
      onError: error => errors.push(error)
    })

    transport.log('INFO', 'one')
    await transport.flush()

    expect(errors).toEqual([new Error('no such field')])
    expect(memory.records).toEqual([])
  })
})
