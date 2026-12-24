import { describe, expect, test } from 'bun:test'
import { redactRequest } from '../../src/utils/redact'

/** Quadratic patterns took over three seconds here; a linear one takes a few ms. */
const LENGTH = 64_000
const LIMIT_MS = 1500
const PLAIN = 'x'.repeat(LENGTH)
const WIDE = 'ก'.repeat(LENGTH)

const withReferer = (referer: string): Request =>
  new Request('http://localhost/', { headers: { referer } })

/** Bun before 1.4 hands over an absolute request line as the client wrote it. */
const asWritten = (url: string): Request =>
  Object.defineProperty(new Request('http://localhost/'), 'url', { value: url })

const read = (request: Request): string => {
  const { headers, url } = redactRequest(request)
  return `${url} ${headers.get('referer')}`
}

describe('a long URL from a client does not block the process', () => {
  test.each([
    ['a relative Referer without a value', withReferer(`/?${PLAIN}`)],
    ['a relative Referer with a parameter', withReferer(`/;${PLAIN}`)],
    ['a path', asWritten(`http://localhost/${WIDE}`)],
    ['a path parameter', asWritten(`http://localhost/;${WIDE}`)],
    ['a host', asWritten(`http://${WIDE}/`)],
    ['a query', asWritten(`http://localhost/?${WIDE}`)]
  ])('in %s', (_, request) => {
    const startedAt = performance.now()
    read(request)
    expect(performance.now() - startedAt).toBeLessThan(LIMIT_MS)
  })

  test('and the values in it are still masked', () => {
    expect(read(withReferer(`/a;token=b/c?${PLAIN}&token=d?&e=f&=g`))).toBe(
      `http://localhost/ /a;token=redacted/c?${PLAIN}&token=redacted&e=f&=g`
    )
  })
})
