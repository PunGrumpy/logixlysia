import { describe, expect, test } from 'bun:test'
import { defineErrors } from '../../src'

const PaymentErrors = defineErrors(
  {
    CARD_DECLINED: {
      fix: 'Try a different card, or contact your bank.',
      link: 'https://docs.example.com/errors/card-declined',
      message: 'Card declined',
      status: 402,
      why: 'The issuing bank rejected the charge.'
    },
    INSUFFICIENT_FUNDS: {
      message: (params: { available: number; required: number }) =>
        `This order needs ${params.required} credits, you have ${params.available}`,
      status: 402
    }
  },
  { prefix: 'PAYMENT_' }
)

describe('defineErrors types', () => {
  test('factory arguments are typed from the definition', () => {
    const compileOnly = () => {
      // @ts-expect-error — params are required when message is a function
      PaymentErrors.INSUFFICIENT_FUNDS()
      // @ts-expect-error — a param has the wrong type
      PaymentErrors.INSUFFICIENT_FUNDS({ available: 'one', required: 2 })
      // @ts-expect-error — a string message takes no params
      PaymentErrors.CARD_DECLINED({ available: 1 })
      // @ts-expect-error — code comes from the catalog, not the call site
      PaymentErrors.CARD_DECLINED({ code: 'OTHER' })
      // @ts-expect-error — no such entry
      PaymentErrors.NOPE()
      // @ts-expect-error — status must be a number
      defineErrors({ X: { message: 'x', status: '404' } })

      PaymentErrors.INSUFFICIENT_FUNDS(
        { available: 1, required: 2 },
        { internal: 1 }
      )
      PaymentErrors.CARD_DECLINED({ cause: new Error('x') })
    }
    const code: 'PAYMENT_CARD_DECLINED' = PaymentErrors.CARD_DECLINED.code
    const caught: unknown = PaymentErrors.CARD_DECLINED()
    // `caught.status` compiles only because `is` narrowed `unknown` to HttpError.
    const status = PaymentErrors.CARD_DECLINED.is(caught) ? caught.status : 0

    expect([typeof compileOnly, code, status]).toEqual([
      'function',
      'PAYMENT_CARD_DECLINED',
      402
    ])
  })

  test('meta is typed from the definition', () => {
    const Errors = defineErrors({
      BUSY: { message: 'Busy', meta: { retryable: true }, status: 503 },
      GONE: { message: 'Gone', status: 410 }
    })
    const fromError: true = Errors.BUSY().meta.retryable
    const fromFactory: true = Errors.BUSY.meta.retryable
    const none: undefined = Errors.GONE().meta
    const compileOnly = () => {
      // @ts-expect-error — meta is read-only
      Errors.BUSY.meta.retryable = false
      // @ts-expect-error — meta is a record, not a primitive
      defineErrors({ X: { message: 'x', meta: 'retry', status: 400 } })
      // @ts-expect-error — the catalog link function returns a string
      defineErrors({ X: { message: 'x', status: 400 } }, { link: () => 1 })
    }

    expect([fromError, fromFactory, none, typeof compileOnly]).toEqual([
      true,
      true,
      undefined,
      'function'
    ])
  })
})
