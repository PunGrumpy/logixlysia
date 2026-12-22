import { describe, expect, test } from 'bun:test'
import { createDatadogTransport } from '../../src/datadog'
import type { LogLevel } from '../../src/interfaces'
import { stubEnv, stubFetch } from './helpers'

const CLEAR_ENV = {
  DD_API_KEY: undefined,
  DD_ENV: undefined,
  DD_HOSTNAME: undefined,
  DD_SERVICE: undefined,
  DD_SITE: undefined,
  DD_TAGS: undefined,
  DD_VERSION: undefined
}

const sentError = async (
  level: LogLevel,
  error: unknown,
  meta: Record<string, unknown> = {}
): Promise<unknown> => {
  const restoreEnv = stubEnv(CLEAR_ENV)
  const stub = stubFetch()
  try {
    const transport = createDatadogTransport({ apiKey: 'dd-key' })
    transport.log(level, 'failed', { ...meta, error })
    await transport.flush()
    const [event] = JSON.parse(stub.calls[0]?.body ?? '[]') as Record<
      string,
      unknown
    >[]
    return event?.error
  } finally {
    stub.restore()
    restoreEnv()
  }
}

describe('Datadog error.kind', () => {
  test('an error with no stack is sent with its name as kind', async () => {
    expect(
      await sentError('ERROR', {
        message: 'Order failed',
        name: 'StatusResponse',
        status: 500
      })
    ).toEqual({
      kind: 'StatusResponse',
      message: 'Order failed',
      name: 'StatusResponse',
      status: 500
    })
  })

  test('an error with a stack keeps it and gains kind', async () => {
    const stack = 'TypeError: x is undefined\n    at handler (app.ts:1:1)'
    expect(
      await sentError('ERROR', {
        message: 'x is undefined',
        name: 'TypeError',
        stack
      })
    ).toEqual({
      kind: 'TypeError',
      message: 'x is undefined',
      name: 'TypeError',
      stack
    })
  })

  test('a warning gains no kind', async () => {
    expect(
      await sentError('WARNING', {
        message: 'Not found',
        name: 'NotFoundError',
        status: 404
      })
    ).toEqual({ message: 'Not found', name: 'NotFoundError', status: 404 })
  })

  const notFound = { message: 'no user', name: 'HttpError', status: 404 }

  test('a logged 4xx error gains no kind', async () => {
    expect(await sentError('ERROR', notFound)).toEqual(notFound)
    expect(
      await sentError('ERROR', { message: 'no user' }, { status: 404 })
    ).toEqual({ message: 'no user' })
  })

  test('a 4xx error behind a 500 response gains kind', async () => {
    expect(await sentError('ERROR', notFound, { status: 500 })).toEqual({
      ...notFound,
      kind: 'HttpError'
    })
  })

  test.each([302, 399, 500, 503])(
    'a logged error with status %d gains kind',
    async status => {
      const error = { ...notFound, status }
      expect(await sentError('ERROR', error)).toEqual({
        ...error,
        kind: 'HttpError'
      })
    }
  )

  test("the caller's kind on a 4xx error is kept", async () => {
    const error = { ...notFound, kind: 'MissingUser' }
    expect(await sentError('ERROR', error)).toEqual(error)
  })

  test("the caller's kind is kept", async () => {
    expect(
      await sentError('ERROR', {
        kind: 'OrderError',
        message: 'Order failed',
        name: 'Error'
      })
    ).toEqual({ kind: 'OrderError', message: 'Order failed', name: 'Error' })
  })

  test('a thrown string is sent with the kind Error', async () => {
    expect(
      await sentError('ERROR', {
        message: 'Order failed',
        value: 'Order failed'
      })
    ).toEqual({ kind: 'Error', message: 'Order failed', value: 'Order failed' })
  })

  test('a thrown plain object is sent with the kind Error', async () => {
    expect(
      await sentError('ERROR', { code: 'E_FAIL', message: 'Order failed' })
    ).toEqual({ code: 'E_FAIL', kind: 'Error', message: 'Order failed' })
  })

  test('an error without a string name gets the kind Error', async () => {
    expect(await sentError('ERROR', { message: 'boom' })).toEqual({
      kind: 'Error',
      message: 'boom'
    })
    expect(await sentError('ERROR', { message: 'boom', name: '' })).toEqual({
      kind: 'Error',
      message: 'boom',
      name: ''
    })
    expect(await sentError('ERROR', { message: 'boom', name: 42 })).toEqual({
      kind: 'Error',
      message: 'boom',
      name: 42
    })
  })

  test('an error that is not a plain object is sent as before', async () => {
    expect(await sentError('ERROR', 'boom')).toBe('boom')
  })
})
