import { describe, expect, test } from 'bun:test'
import { redact } from '../../src/utils/redact'

const MASKED = [
  'passphrase',
  'ssh_passphrase',
  'pwd',
  'credentials',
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
  'functions'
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
})
