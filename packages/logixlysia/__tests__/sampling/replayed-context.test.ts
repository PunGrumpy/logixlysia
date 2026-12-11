import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import type { Options } from '../../src/interfaces'
import { spyConsole } from '../_helpers/console'
import { waitFor } from '../_helpers/wait-for'

interface Captured {
  level: string
  message: string
  meta: Record<string, unknown>
}

const rescueOnError: NonNullable<Options['config']>['sampling'] = {
  head: { DEBUG: 0, INFO: 0 },
  tail: { status: 500 }
}

const buildApp = (
  config: NonNullable<Options['config']>,
  captured: Captured[]
) =>
  new Elysia()
    .use(
      logixlysia({
        config: {
          disableFileLogging: true,
          disableInternalLogger: true,
          showStartupMessage: false,
          ...config,
          transports: [
            {
              log: (level, message, meta) => {
                // A transport gets the live record; clone it as it arrives.
                captured.push({
                  level,
                  message,
                  meta: structuredClone(meta ?? {})
                })
              }
            }
          ]
        }
      })
    )
    .get('/charge', ({ log }) => {
      log.mergeContext({ step: 'validate' })
      const attempt = { count: 1, tags: ['first'] }
      log.debug('validating', { attempt })
      attempt.count = 2
      attempt.tags.push('retry')
      log.mergeContext({ cardLast4: '4242', step: 'charge' })
      throw new Error('charge failed')
    })
    .get('/circular', ({ log }) => {
      const node: Record<string, unknown> = { name: 'root' }
      node.self = node
      log.info('walked the graph', { node, cause: new Error('upstream') })
      throw new Error('graph failed')
    })

const run = async (
  config: NonNullable<Options['config']>,
  path: string
): Promise<Captured[]> => {
  const captured: Captured[] = []
  await buildApp(config, captured).handle(
    new Request(`http://localhost${path}`)
  )
  await waitFor(() => captured.some(entry => entry.level === 'ERROR'))
  return captured
}

const contextOf = (entries: Captured[], message: string): unknown =>
  entries.find(entry => entry.message === message)?.meta.context

describe('a line tail sampling rescues', () => {
  test('shows the context it was logged with, as an unsampled line does', async () => {
    const unsampled = await run({}, '/charge')
    const rescued = await run({ sampling: rescueOnError }, '/charge')

    const expected = {
      attempt: { count: 1, tags: ['first'] },
      step: 'validate'
    }
    expect(contextOf(unsampled, 'validating')).toEqual(expected)
    expect(contextOf(rescued, 'validating')).toEqual(expected)
  })

  test('still gives the failure line the final context', async () => {
    const rescued = await run({ sampling: rescueOnError }, '/charge')

    expect(contextOf(rescued, 'charge failed')).toMatchObject({
      cardLast4: '4242',
      step: 'charge'
    })
  })

  test('keeps an Error and a circular object as an unsampled line has them', async () => {
    const rescued = await run({ sampling: rescueOnError }, '/circular')

    const context = contextOf(rescued, 'walked the graph') as {
      cause: unknown
      node: { name: string; self: unknown }
    }
    expect(context.cause).toBeInstanceOf(Error)
    expect(context.node.name).toBe('root')
    expect(context.node.self).toBe(context.node)
  })

  test('prints the context it was logged with on a JSON console line', async () => {
    const { restore, spies } = spyConsole()
    try {
      await buildApp(
        {
          consoleFormat: 'json',
          disableInternalLogger: false,
          sampling: rescueOnError
        },
        []
      ).handle(new Request('http://localhost/charge'))
      await waitFor(() => spies.debug.mock.calls.length > 0)
    } finally {
      restore()
    }

    const line = JSON.parse(String(spies.debug.mock.calls[0]?.[0])) as {
      context?: unknown
    }
    expect(line.context).toEqual({
      attempt: { count: 1, tags: ['first'] },
      step: 'validate'
    })
  })
})
