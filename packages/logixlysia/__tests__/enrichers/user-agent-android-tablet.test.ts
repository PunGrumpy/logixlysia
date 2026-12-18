import { describe, expect, test } from 'bun:test'
import { userAgentEnricher } from '../../src/enrichers'

const parse = (userAgent: string) =>
  userAgentEnricher().request?.(
    new Request('http://localhost/', { headers: { 'user-agent': userAgent } })
  )?.ua as Record<string, unknown>

describe('userAgentEnricher Android devices', () => {
  test('reports an Android tablet, which sends no "Mobile" token, as a tablet', () => {
    const ua = parse(
      'Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    )

    expect(ua.device).toBe('tablet')
    expect(ua.os).toBe('Android')
  })

  test('keeps an Android phone as mobile', () => {
    const ua = parse(
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'
    )

    expect(ua.device).toBe('mobile')
    expect(ua.os).toBe('Android')
  })
})
