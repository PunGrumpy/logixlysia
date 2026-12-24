import { describe, expect, test } from 'bun:test'
import { redact, redactRequest } from '../../src/utils/redact'

const RULES = {}

// A URL setter that refuses a value throws nothing and keeps the old one.
describe('a URL part the setter refuses to change is still masked', () => {
  test('an IPv6 host in the request URL', () => {
    const request = new Request('http://[2001:db8::dead]:3000/x')
    expect(redactRequest(request, RULES).url).not.toContain('2001:db8::dead')
  })

  test('an IPv6 host in a logged URL object', () => {
    const { u } = redact({ u: new URL('http://[2001:db8::dead]/x') })
    expect(String(u)).not.toContain('2001:db8::dead')
  })

  test('an email in a mailto URL object', () => {
    const { u } = redact({ u: new URL('mailto:bob@example.com') })
    expect(String(u)).not.toContain('bob@example.com')
  })

  test('an IPv6 host that is no address of a client is kept', () => {
    const { u } = redact({ u: new URL('http://[::]:3000/x') })
    expect(String(u)).toBe('http://[::]:3000/x')
  })

  test('an IPv4 host is masked, as before', () => {
    const { u } = redact({ u: new URL('http://10.1.2.3/x') })
    expect(String(u)).toBe('http://redacted/x')
  })
})
