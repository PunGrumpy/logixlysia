import { describe, expect, test } from 'bun:test'
import type { AnyElysia } from 'elysia'
import { logixlysia } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import { laterTurns } from '../_helpers/later-turns'
import { layouts } from '../_helpers/layouts'

const refuse = (): never => {
  throw new Error('not readable')
}

const refusing = (...names: string[]): object =>
  Object.defineProperties(
    {},
    Object.fromEntries(
      names.map(name => [name, { enumerable: true, get: refuse }])
    )
  )

const ANSWERS: Record<string, () => object> = {
  'a `constructor` that throws': () => refusing('constructor'),
  'a `next` that throws': () => refusing('next'),
  'a class named Response whose fields throw': () =>
    Object.create(refusing('body', 'headers', 'status'), {
      constructor: { value: { name: 'Response' } }
    }),
  'a name of its class that throws': () => ({ constructor: refusing('name') })
}

const HOOKS: Record<string, (app: AnyElysia) => AnyElysia> = {
  onAfterHandle: app => app.onAfterHandle(() => 'fine'),
  mapResponse: app => app.mapResponse(() => new Response('fine'))
}

describe.each(layouts)('an answer nobody can read: %s', (_name, layout) => {
  describe.each(Object.entries(HOOKS))(
    'reaches %s, which answers in its place',
    (_hook, answerInstead) => {
      test.each(Object.entries(ANSWERS))('%s', async (_answer, answer) => {
        const outcomes = await Promise.all(
          [false, true].map(async requestId => {
            const memory = createMemoryTransport()
            const app = layout({
              before: outer => outer,
              plugin: () =>
                logixlysia({
                  config: {
                    requestId,
                    transports: [memory],
                    useTransportsOnly: true
                  }
                }),
              routes: routed => answerInstead(routed).get('/', answer)
            })
            const response = await app.handle(new Request('http://localhost/'))
            const text = await response.text()
            await laterTurns()
            const lines = memory.records.map(record => record.status)
            return { lines, status: response.status, text }
          })
        )

        const outcome = { lines: [200], status: 200, text: 'fine' }
        expect(outcomes).toStrictEqual([outcome, outcome])
      })
    }
  )
})
