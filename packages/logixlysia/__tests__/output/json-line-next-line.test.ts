import { describe, expect, test } from 'bun:test'
import { formatJsonLine } from '../../src/output/json-line'

const NEXT_LINE = String.fromCodePoint(0x85)

describe('JSON line', () => {
  test('escapes U+0085, which is a Unicode line boundary', () => {
    const message = `a${NEXT_LINE}forged`
    const line = formatJsonLine(
      'INFO',
      { message },
      new Request('http://localhost/'),
      { durationMs: 1, pathname: '/', search: '' },
      {}
    )
    expect(JSON.parse(line).message).toBe(message)
    expect(line).not.toContain(NEXT_LINE)
  })
})
