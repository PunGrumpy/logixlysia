import { describe, expect, test } from 'bun:test'
import { redact } from '../../src/utils/redact'

const MASKED = [
  'passphrase',
  'ssh_passphrase',
  'cvc',
  'cvv2',
  'encryption_key',
  'encryptionKey',
  'master_key',
  'masterKey',
  'X-Auth-Key',
  'x-functions-key',
  'Ocp-Apim-Subscription-Key'
]

const KEPT = [
  'pass',
  'card',
  'auth',
  'otp',
  'keyboard',
  'primary_key',
  'sort_key',
  'partition_key',
  'cache_key',
  'idempotency_key',
  'master',
  'subscription',
  'functions',
  'pwd',
  'PWD',
  'credentials',
  'subscriptionKey',
  'subscription_key'
]

const asRecord = (keys: readonly string[]): Record<string, string> =>
  Object.fromEntries(keys.map(key => [key, 'value-1234']))

describe('credential names', () => {
  test.each(MASKED)('%s is masked', key => {
    const result = redact(asRecord([key])) as Record<string, unknown>
    expect(result[key]).not.toBe('value-1234')
  })

  test.each(KEPT)('%s keeps its value', key => {
    const result = redact(asRecord([key])) as Record<string, unknown>
    expect(result[key]).toBe('value-1234')
  })

  test('credentials keeps a Fetch mode and masks only the secret inside an object', () => {
    expect(redact({ credentials: 'include' })).toEqual({
      credentials: 'include'
    })
    expect(
      redact({ credentials: { provider: 'oauth', accessToken: 'abc12345' } })
    ).toEqual({
      credentials: { provider: 'oauth', accessToken: '[REDACTED]' }
    })
  })

  test('pwd keeps a working directory', () => {
    expect(redact({ pwd: '/srv/app', PWD: '/srv/app' })).toEqual({
      pwd: '/srv/app',
      PWD: '/srv/app'
    })
  })

  test('Ocp-Apim-Subscription-Key is masked in Headers', () => {
    const headers = redact(
      new Headers({ 'Ocp-Apim-Subscription-Key': 'value-1234' })
    ) as Headers
    expect(headers.get('ocp-apim-subscription-key')).not.toBe('value-1234')
  })
})
