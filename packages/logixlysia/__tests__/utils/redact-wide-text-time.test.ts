import { describe, expect, mock, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { redactString } from '../../src/utils/redact'

/** Quadratic patterns took over seven seconds here; a linear one takes a few ms. */
const LENGTH = 64_000
const LIMIT_MS = 1500
const WIDE = 'ก'.repeat(LENGTH)

const elapsed = (work: () => void): number => {
  const startedAt = performance.now()
  work()
  return performance.now() - startedAt
}

describe('a long word outside Latin-1 does not block the process', () => {
  test.each([
    ['a URL', `https://${WIDE}`],
    ['a URL password', `https://user:${WIDE}`],
    ['a parameter after a URL password', `https://user:a@host;${WIDE}`],
    ['the JSON after a URL with a port', `https://host:1",${WIDE}`],
    ['a query name', `/search?${WIDE} a=1`],
    ['a path parameter', `/search;${WIDE} a=1`],
    ['a form body', `${WIDE}&a=1`]
  ])('in %s', (_, text) => {
    expect(elapsed(() => redactString(text))).toBeLessThan(LIMIT_MS)
  })

  test('in an error message with a line that looks like a stack frame', async () => {
    const original = console.error
    console.error = mock(() => {})
    try {
      const app = new Elysia()
        .use(logixlysia({ config: { showStartupMessage: false } }))
        .post('/', ({ body }) => {
          throw new Error(String(body))
        })
      const startedAt = performance.now()
      const response = await app.handle(
        new Request('http://localhost/', {
          body: `x\nat ${WIDE}`,
          headers: { 'content-type': 'text/plain' },
          method: 'POST'
        })
      )
      expect(response.status).toBe(500)
      expect(performance.now() - startedAt).toBeLessThan(LIMIT_MS)
    } finally {
      console.error = original
    }
  })

  test('and the values next to it are still masked', () => {
    expect(redactString('http://ผู้ใช้:รหัสผ่าน@host/?ชื่อ=1&token=ลับมาก')).toBe(
      'http://ผู้ใช้:[REDACTED]@host/?ชื่อ=1&token=[REDACTED]'
    )
  })
})
