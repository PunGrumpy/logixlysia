import { describe, expect, mock, test } from 'bun:test'
import { Elysia } from 'elysia'
import { defineErrors, HttpError, listErrors, logixlysia } from '../../src'

const FIX = 'Try a different card, or contact your bank.'
const LINK = 'https://docs.example.com/errors/card-declined'
const WHY = 'The issuing bank rejected the charge.'

const PaymentErrors = defineErrors(
  {
    CARD_DECLINED: {
      fix: FIX,
      link: LINK,
      message: 'Card declined',
      status: 402,
      why: WHY
    },
    INSUFFICIENT_FUNDS: {
      message: (params: { available: number; required: number }) =>
        `This order needs ${params.required} credits, you have ${params.available}`,
      status: 402
    }
  },
  { prefix: 'PAYMENT_' }
)

const PARAMS = { available: 3, required: 10 }

describe('defineErrors', () => {
  test('a factory builds an HttpError with the declared fields', () => {
    const error = PaymentErrors.CARD_DECLINED()

    expect(error).toBeInstanceOf(HttpError)
    expect(error.status).toBe(402)
    expect(error.message).toBe('Card declined')
    expect(error.code).toBe('PAYMENT_CARD_DECLINED')
    expect(error.why).toBe(WHY)
    expect(error.fix).toBe(FIX)
    expect(error.link).toBe(LINK)
  })

  test('a function message is built from the params', () => {
    expect(PaymentErrors.INSUFFICIENT_FUNDS(PARAMS).message).toBe(
      'This order needs 10 credits, you have 3'
    )
  })

  test('init passes cause and internal through', () => {
    const cause = new Error('gateway timeout')
    const declined = PaymentErrors.CARD_DECLINED({
      cause,
      internal: { gatewayCode: 'do_not_honor' }
    })
    const insufficient = PaymentErrors.INSUFFICIENT_FUNDS(PARAMS, {
      internal: 1
    })

    expect(declined.cause).toBe(cause)
    expect(declined.internal).toEqual({ gatewayCode: 'do_not_honor' })
    expect(insufficient.internal).toBe(1)
    expect(declined.toJSON()).not.toHaveProperty('internal')
    expect(insufficient.toJSON()).not.toHaveProperty('internal')
  })

  test('the code is the prefix and the key, and works without a prefix', () => {
    expect(PaymentErrors.CARD_DECLINED.code).toBe('PAYMENT_CARD_DECLINED')
    expect(PaymentErrors.CARD_DECLINED.status).toBe(402)
    expect(
      defineErrors({ NOT_FOUND: { message: 'Not found', status: 404 } })
        .NOT_FOUND.code
    ).toBe('NOT_FOUND')
  })

  test('is narrows to errors of that entry only', () => {
    const { is } = PaymentErrors.CARD_DECLINED

    expect(is(PaymentErrors.CARD_DECLINED())).toBe(true)
    expect(is(PaymentErrors.INSUFFICIENT_FUNDS(PARAMS))).toBe(false)
    expect(is(new HttpError(402, 'x', { code: 'PAYMENT_CARD_DECLINED' }))).toBe(
      true
    )
    expect(is(new Error('x'))).toBe(false)
    expect(is({ code: 'PAYMENT_CARD_DECLINED' })).toBe(false)
    expect(is(undefined)).toBe(false)
  })

  test('a thrown factory error answers JSON and is logged with its code', async () => {
    const events: Record<string, unknown>[] = []
    const transport = mock(
      (_level: string, _message: string, meta?: Record<string, unknown>) => {
        events.push(meta ?? {})
      }
    )

    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            disableFileLogging: true,
            disableInternalLogger: true,
            transports: [{ log: transport }]
          }
        })
      )
      .get('/pay', () => {
        throw PaymentErrors.CARD_DECLINED({
          internal: { secret: 'do-not-send' }
        })
      })

    const response = await app.handle(new Request('http://localhost/pay'))
    const text = await response.text()

    expect(response.status).toBe(402)
    expect(JSON.parse(text)).toEqual({
      code: 'PAYMENT_CARD_DECLINED',
      fix: FIX,
      link: LINK,
      message: 'Card declined',
      status: 402,
      why: WHY
    })
    expect(text).not.toContain('do-not-send')
    expect(events[0]?.error).toMatchObject({ code: 'PAYMENT_CARD_DECLINED' })
  })

  test("a catalog link string is every entry's link unless the entry has one", () => {
    const catalog = defineErrors(
      {
        GONE: { message: 'Gone', status: 410 },
        OWN: { link: LINK, message: 'Own', status: 400 }
      },
      { link: 'https://docs.example.com/errors' }
    )

    expect(catalog.GONE().link).toBe('https://docs.example.com/errors')
    expect(catalog.OWN().link).toBe(LINK)
    expect(listErrors(catalog).map(entry => entry.link)).toEqual([
      'https://docs.example.com/errors',
      LINK
    ])
  })

  test("a catalog link function builds each entry's link from its code and key", () => {
    const link = mock(
      ({ code, key }: { code: string; key: string }) =>
        `https://docs.example.com/errors/${code}?key=${key}`
    )
    const catalog = defineErrors(
      {
        GONE: { message: 'Gone', status: 410 },
        OWN: { link: LINK, message: 'Own', status: 400 }
      },
      { link, prefix: 'APP_' }
    )

    expect(catalog.GONE().link).toBe(
      'https://docs.example.com/errors/APP_GONE?key=GONE'
    )
    expect(catalog.OWN().link).toBe(LINK)
    expect(link).toHaveBeenCalledTimes(1)
  })

  test('meta is on the factory and the error, and never in the log or the response', async () => {
    const meta = { retryable: true, secret: 'meta-only' }
    const catalog = defineErrors({
      BUSY: { message: 'Busy', meta, status: 503, why: 'Overloaded.' }
    })
    const events: Record<string, unknown>[] = []
    const transport = mock(
      (_level: string, _message: string, record?: Record<string, unknown>) => {
        events.push(record ?? {})
      }
    )
    const app = new Elysia()
      .use(
        logixlysia({
          config: {
            disableFileLogging: true,
            disableInternalLogger: true,
            transports: [{ log: transport }]
          }
        })
      )
      .get('/busy', () => {
        throw catalog.BUSY()
      })

    const response = await app.handle(new Request('http://localhost/busy'))
    const text = await response.text()
    const error = catalog.BUSY()

    expect(catalog.BUSY.meta).toBe(meta)
    expect(error.meta).toBe(meta)
    expect(error.toJSON()).not.toHaveProperty('meta')
    expect(JSON.stringify(error)).not.toContain('meta-only')
    expect(listErrors(catalog)[0]).not.toHaveProperty('meta')
    expect(response.status).toBe(503)
    expect(text).not.toContain('meta-only')
    expect(events[0]?.error).toMatchObject({ code: 'BUSY' })
    expect(JSON.stringify(events)).not.toContain('meta-only')
  })

  test('an entry without meta has none', () => {
    expect(PaymentErrors.CARD_DECLINED.meta).toBeUndefined()
    expect(PaymentErrors.CARD_DECLINED().meta).toBeUndefined()
  })

  test.each([
    [
      { BAD: { message: 'x', status: 200 } },
      "logixlysia: invalid error definition 'BAD' — status must be an integer from 400 to 599, got 200"
    ],
    [
      { BAD: { message: 'x', status: 600 } },
      "logixlysia: invalid error definition 'BAD' — status must be an integer from 400 to 599, got 600"
    ],
    [
      { BAD: { message: 'x', status: 404.5 } },
      "logixlysia: invalid error definition 'BAD' — status must be an integer from 400 to 599, got 404.5"
    ],
    [
      { BAD: { message: 'x', status: '404' } },
      "logixlysia: invalid error definition 'BAD' — status must be an integer from 400 to 599, got '404'"
    ],
    [
      { BAD: { message: 'x' } },
      "logixlysia: invalid error definition 'BAD' — status must be an integer from 400 to 599, got undefined"
    ],
    [
      { BAD: { message: 42, status: 400 } },
      "logixlysia: invalid error definition 'BAD' — message must be a string or a function, got number"
    ],
    [
      { BAD: { fix: 1, message: 'x', status: 400 } },
      "logixlysia: invalid error definition 'BAD' — fix must be a string, got number"
    ],
    [
      { BAD: { message: 'x', status: 400, why: 1 } },
      "logixlysia: invalid error definition 'BAD' — why must be a string, got number"
    ],
    [
      { BAD: { link: 1, message: 'x', status: 400 } },
      "logixlysia: invalid error definition 'BAD' — link must be a string, got number"
    ],
    [
      { BAD: { message: 'x', meta: 'retry', status: 400 } },
      "logixlysia: invalid error definition 'BAD' — meta must be an object, got string"
    ],
    [
      { BAD: { message: 'x', meta: [], status: 400 } },
      "logixlysia: invalid error definition 'BAD' — meta must be an object, got array"
    ],
    [
      { BAD: null },
      "logixlysia: invalid error definition 'BAD' — must be an object, got null"
    ],
    [
      { BAD: { message: 'x', status: 400, tags: ['billing'] } },
      "logixlysia: invalid error definition 'BAD' — unknown field 'tags'"
    ],
    [
      null,
      'logixlysia: invalid error catalog — definitions must be an object, got null'
    ],
    [
      [],
      'logixlysia: invalid error catalog — definitions must be an object, got array'
    ]
  ])('rejects a bad definition at definition time: %p', (input, message) => {
    expect(() => defineErrors(input as never)).toThrow(message)
  })

  test('rejects a prefix that is not a string', () => {
    expect(() =>
      defineErrors({ A: { message: 'x', status: 400 } }, {
        prefix: 1
      } as never)
    ).toThrow(
      'logixlysia: invalid error catalog — prefix must be a string, got number'
    )
  })

  test('rejects a catalog link that is not a string or a function', () => {
    expect(() =>
      defineErrors({ A: { message: 'x', status: 400 } }, {
        link: 1
      } as never)
    ).toThrow(
      'logixlysia: invalid error catalog — link must be a string or a function, got number'
    )
  })

  test('rejects a catalog link function that does not return a string', () => {
    expect(() =>
      defineErrors({ A: { message: 'x', status: 400 } }, {
        link: () => null
      } as never)
    ).toThrow(
      "logixlysia: invalid error definition 'A' — the catalog link function must return a string, got null"
    )
  })

  test('a key that names an object built-in is an entry like any other', () => {
    const definitions = JSON.parse(
      '{"__proto__":{"message":"x","status":400},"is":{"message":"y","status":409}}'
    )
    const catalog = defineErrors(definitions)

    expect(listErrors(catalog)).toEqual([
      { code: '__proto__', message: 'x', status: 400 },
      { code: 'is', message: 'y', status: 409 }
    ])
    expect(catalog.is?.().status).toBe(409)
  })

  test('accepts every status from 400 to 599', () => {
    expect(() =>
      defineErrors({
        HIGH: { message: 'x', status: 599 },
        LOW: { message: 'x', status: 400 }
      })
    ).not.toThrow()
  })
})

describe('listErrors', () => {
  test('returns plain data in definition order', () => {
    const list = listErrors(PaymentErrors)

    expect(list).toEqual([
      {
        code: 'PAYMENT_CARD_DECLINED',
        fix: FIX,
        link: LINK,
        message: 'Card declined',
        status: 402,
        why: WHY
      },
      { code: 'PAYMENT_INSUFFICIENT_FUNDS', status: 402 }
    ])
    expect(list[1]).not.toHaveProperty('message')
    expect(list[1]).not.toHaveProperty('why')
    expect(list[1]).not.toHaveProperty('fix')
    expect(list[1]).not.toHaveProperty('link')
    expect(JSON.stringify(list[1])).toBe(
      '{"code":"PAYMENT_INSUFFICIENT_FUNDS","status":402}'
    )
  })

  test('returns copies', () => {
    const [entry] = listErrors(PaymentErrors)
    if (entry) {
      entry.message = 'changed'
    }

    expect(listErrors(PaymentErrors)[0]?.message).toBe('Card declined')
  })

  test('rejects a value that is not a defineErrors catalog', () => {
    expect(() =>
      listErrors({ X: () => new HttpError(400, 'x') } as never)
    ).toThrow(
      "logixlysia: listErrors takes a catalog from defineErrors(); 'X' is not one of its factories"
    )
  })
})
