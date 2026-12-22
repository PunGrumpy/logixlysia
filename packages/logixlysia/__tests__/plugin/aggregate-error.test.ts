import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import type { Options } from '../../src'
import { buildContextTreeLines } from '../../src/logger/create-logger'
import { createMemoryTransport } from '../../src/testing'
import type { MemoryRecord } from '../../src/testing'
import { normalizeLoggedError } from '../../src/utils/error'
import { spyConsole } from '../_helpers/console'

const plain = { config: { useColors: false } }

/** What the console prints and what a transport receives for one failure. */
const logged = async (
  handler: () => unknown,
  config: Options['config'] = {},
  preset?: Options['preset']
): Promise<{ record: MemoryRecord | undefined; text: string }> => {
  const { restore, spies } = spyConsole(['error', 'warn', 'info'])
  const transport = createMemoryTransport()
  try {
    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            disableFileLogging: true,
            transports: [transport],
            useColors: false,
            ...config
          },
          preset
        })
      )
      .get('/agg', handler)
    await app.handle(new Request('http://localhost/agg'))
    const text = Object.values(spies)
      .flatMap(spy => spy.mock.calls.map(call => String(call[0])))
      .join('\n')
    return { record: transport.records[0], text }
  } finally {
    restore()
  }
}

const noReplica = () =>
  Promise.any([
    Promise.reject(new Error('replica a: ECONNREFUSED')),
    Promise.reject(new TypeError('replica b: bad reply'))
  ])

const throwing = (error: unknown) => (): never => {
  throw error
}

const errorOf = (error: unknown) => normalizeLoggedError(error, false)

const untitled = (errors: unknown[]): AggregateError =>
  Object.assign(new AggregateError(errors, 'none'), { message: '' })

const replica = (name: string): AggregateError =>
  new AggregateError(
    Array.from({ length: 4 }, (_, index) => new Error(`${name}${index}`)),
    name
  )

const causedBy = (error: unknown): string[] =>
  buildContextTreeLines('ERROR', { error }, plain)
    .filter(line => line.includes('Caused by'))
    .map(line => line.replace(/^ {2}(?:├|└)─ /u, ''))

describe('an AggregateError', () => {
  test('from Promise.any gives its reasons to the transports', async () => {
    const { record } = await logged(noReplica)

    expect(record?.message).toStartWith('2 errors: replica a: ECONNREFUSED')
    expect(record?.error).toMatchObject({
      errors: [
        { message: 'replica a: ECONNREFUSED', name: 'Error' },
        { message: 'replica b: bad reply', name: 'TypeError' }
      ],
      name: 'AggregateError'
    })
  })

  test('from Promise.any is written whole on the JSON line', async () => {
    const { text } = await logged(noReplica, {}, 'json')

    expect(JSON.parse(text)).toMatchObject({
      error: {
        errors: [
          { message: 'replica a: ECONNREFUSED' },
          { message: 'replica b: bad reply' }
        ]
      },
      message: '2 errors: replica a: ECONNREFUSED'
    })
  })

  test('from Promise.any prints each reason under the line', async () => {
    const { text } = await logged(noReplica)
    const [line, ...tree] = text.split('\n')

    expect(line).toContain('2 errors: replica a: ECONNREFUSED')
    expect(tree.filter(entry => entry.includes('Caused by'))).toEqual([
      expect.stringContaining('Caused by: Error: replica a: ECONNREFUSED'),
      expect.stringContaining('Caused by: TypeError: replica b: bad reply')
    ])
  })

  test('keeps the message it was given', () => {
    const { error, message } = errorOf(
      new AggregateError([new Error('a')], 'no replica answered')
    )

    expect(message).toBe('no replica answered')
    expect(error).toMatchObject({
      errors: [{ message: 'a' }],
      message: 'no replica answered'
    })
  })

  test.each<[unknown[], string]>([
    [[], '0 errors'],
    [[new Error('only')], '1 error: only'],
    [['timed out', new Error('b')], '2 errors: timed out'],
    [['', new Error('b')], '2 errors: b'],
    [[{ message: '' }, ''], '2 errors']
  ])('with no message of its own counts %p', (errors, expected) => {
    expect(errorOf(untitled(errors)).message).toBe(expected)
  })

  test('masks a secret in an inner error', async () => {
    const { record, text } = await logged(
      throwing(
        new AggregateError([new Error('rejected ops@example.com')], 'down')
      ),
      { autoRedact: true }
    )

    expect(text).toContain('Caused by: Error: rejected [REDACTED]')
    expect(text).not.toContain('ops@example.com')
    expect(JSON.stringify(record)).not.toContain('ops@example.com')
  })

  test('masks a secret in an inner error of a context field', async () => {
    const failure = new AggregateError(
      [new Error('rejected ops@example.com')],
      'down'
    )
    const transport = createMemoryTransport()
    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            autoRedact: true,
            transports: [transport],
            useTransportsOnly: true
          }
        })
      )
      .get('/', ({ log }) => {
        log.warn('retrying', { failure })
        return 'ok'
      })
    await app.handle(new Request('http://localhost/'))

    const held = transport.records[0]?.context?.failure as AggregateError
    expect((held.errors[0] as Error).message).toBe('rejected [REDACTED]')
  })

  test('keeps an entry that is not an error as it is', () => {
    const failure = new AggregateError(['timed out', 503, undefined], 'down')

    expect(errorOf(failure).error.errors).toEqual(['timed out', 503, undefined])
    expect(causedBy(errorOf(failure).error)).toEqual([
      'Caused by: timed out',
      'Caused by: 503',
      'Caused by: undefined'
    ])
  })

  test('prints equal reasons as often as they occur', () => {
    const failure = new AggregateError(['timed out', 'timed out'], 'down')

    expect(causedBy(failure)).toHaveLength(2)
  })

  test('that holds itself is cut', () => {
    const loop = new AggregateError([], 'loop')
    loop.errors.push(loop)

    const { error } = errorOf(loop)
    expect(() => JSON.stringify(error)).not.toThrow()
    expect(error).toMatchObject({
      errors: [{ errors: [{ errors: [{ message: 'loop' }] }] }]
    })
    expect(causedBy(loop)).toEqual([])
  })

  test('shares one depth limit between errors and cause', () => {
    const deep = new Error('1', {
      cause: new AggregateError(
        [new Error('3', { cause: new Error('4') })],
        '2'
      )
    })

    const { error } = errorOf(deep)
    expect(error).toMatchObject({
      cause: { errors: [{ cause: { message: '4' } }] }
    })
    const deeper = errorOf(new AggregateError([deep], '0')).error
    expect(JSON.stringify(deeper)).toContain('"message":"3"')
    expect(JSON.stringify(deeper)).not.toContain('"message":"4"')
    expect(causedBy(error)).toEqual([
      'Caused by: AggregateError: 2',
      '  Caused by: Error: 3',
      '    Caused by: Error: 4'
    ])
  })

  test('prints the cause next to the errors it holds', () => {
    const failure = new AggregateError([new Error('a')], 'down', {
      cause: new Error('network')
    })

    expect(causedBy(errorOf(failure).error)).toEqual([
      'Caused by: Error: a',
      'Caused by: Error: network'
    ])
  })

  test('with 50 entries keeps the first 10 and counts the rest', () => {
    const { error, message } = errorOf(
      untitled(Array.from({ length: 50 }, (_, index) => new Error(`e${index}`)))
    )

    expect(message).toBe('50 errors: e0')
    const errors = error.errors as unknown[]
    expect(errors).toHaveLength(11)
    expect(errors[9]).toMatchObject({ message: 'e9' })
    expect(errors[10]).toBe('... and 40 more')
    expect(causedBy(error).slice(-2)).toEqual([
      'Caused by: Error: e9',
      'Caused by: ... and 40 more'
    ])
  })

  test('logged as a plain object prints no endless list', () => {
    const errors = Array.from({ length: 50 }, () => 'late')
    const printed = causedBy({
      errors,
      message: 'down',
      name: 'AggregateError'
    })
    expect(printed).toHaveLength(12)
    expect(printed.at(-1)).toBe('Caused by: ... and 39 more')
  })

  test('that holds others keeps 10 errors over all of them', () => {
    const failure = new AggregateError(
      [replica('a'), replica('b'), replica('c')],
      'down'
    )

    const { error } = errorOf(failure)
    expect(error.errors).toMatchObject([
      { errors: ['a0', 'a1', 'a2', 'a3'].map(message => ({ message })) },
      {
        errors: [
          { message: 'b0' },
          { message: 'b1' },
          { message: 'b2' },
          '... and 1 more'
        ]
      },
      { errors: ['... and 4 more'], message: 'c' }
    ])
    const printed = [
      'Caused by: AggregateError: a',
      '  Caused by: Error: a0',
      '  Caused by: Error: a1',
      '  Caused by: Error: a2',
      '  Caused by: Error: a3',
      'Caused by: AggregateError: b',
      '  Caused by: Error: b0',
      '  Caused by: Error: b1',
      '  Caused by: Error: b2',
      '  Caused by: ... and 1 more',
      'Caused by: AggregateError: c',
      '  Caused by: ... and 4 more'
    ]
    expect(causedBy(error)).toEqual(printed)
    expect(causedBy(failure)).toEqual(printed)
  })

  test('does not take an entry it left out for a reason', () => {
    const inner = untitled([new Error('late')])
    const failure = new AggregateError(
      [...Array.from({ length: 9 }, () => 'timed out'), inner],
      'down'
    )

    const { errors } = errorOf(failure).error
    expect((errors as unknown[])[9]).toMatchObject({
      errors: ['... and 1 more'],
      message: '1 error'
    })
  })

  test('whose errors cannot be read is still logged', async () => {
    const failure = Object.defineProperty(
      new AggregateError([], 'down'),
      'errors',
      {
        get: () => {
          throw new Error('unreadable')
        }
      }
    )
    const { record, text } = await logged(throwing(failure))

    expect(record?.error).toMatchObject({
      errors: '[Unserializable]',
      message: 'down'
    })
    expect(text).toContain('Caused by: [Unserializable]')
  })

  test('replaces only the entry that cannot be read', () => {
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()

    expect(
      errorOf(new AggregateError([proxy, new Error('b')], 'down')).error.errors
    ).toEqual(['[Unserializable]', expect.objectContaining({ message: 'b' })])
    expect(errorOf(untitled([proxy, new Error('b')])).message).toBe(
      '2 errors: [Unserializable]'
    )
  })

  test('with an entry whose message cannot be read is still counted', () => {
    const odd = Object.defineProperty(new Date(), 'message', {
      get: () => {
        throw new Error('unreadable')
      }
    })

    expect(errorOf(untitled([odd])).message).toBe('1 error: [Unserializable]')
  })

  test('is recognised by name when it comes from another realm', () => {
    const foreign = Object.assign(new Error('down'), {
      errors: [new Error('a')],
      name: 'AggregateError'
    })

    expect(errorOf(foreign).error.errors).toMatchObject([{ message: 'a' }])
  })

  test('is not any error with an errors field', () => {
    class FormError extends Error {
      override name = 'FormError'
      errors = [new Error('name is required')]
    }

    const { error, message } = errorOf(new FormError(''))
    expect(message).toBe('')
    expect(error).not.toHaveProperty('errors')
    expect(causedBy(new FormError('bad form'))).toEqual([])
  })
})
