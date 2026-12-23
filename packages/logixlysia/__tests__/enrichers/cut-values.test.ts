import { describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { geoEnricher, traceparentEnricher } from '../../src/enrichers'
import { logixlysia } from '../../src/index'
import { createMemoryTransport } from '../../src/testing'

const KEY = `ghp_${'Zk7hunterQx'.repeat(4).slice(0, 36)}`
const TRACEPARENT = `00-${'a'.repeat(32)}-${'b'.repeat(16)}-01`

const netlify = (city: string): string => btoa(JSON.stringify({ city }))

const contextOf = async (headers: Record<string, string>) => {
  const memory = createMemoryTransport()
  const app = new Elysia()
    .use(
      logixlysia({
        config: {
          autoRedact: true,
          disableInternalLogger: true,
          enrichers: [geoEnricher(), traceparentEnricher({ tracestate: true })],
          transports: [memory]
        }
      })
    )
    .get('/', () => 'ok')
  await app.handle(new Request('http://localhost/', { headers }))
  const { context } = await memory.waitFor(({ path }) => path === '/')
  return JSON.stringify(context)
}

// Seeds 17 and 31 of `bun run swarm:hostile` first showed the start of a key.
describe('a header value that an enricher cuts', () => {
  const places = Array.from({ length: KEY.length }, (_, shown) => shown)

  test('geo.city shows no part of a secret at the cut', async () => {
    const texts = await Promise.all(
      places.flatMap(shown => {
        const city = `${'x'.repeat(127 - shown)} ${KEY} end`
        return [
          contextOf({ 'cf-ipcity': city }),
          contextOf({ 'x-vercel-ip-city': encodeURIComponent(city) }),
          contextOf({ 'x-nf-geo': netlify(city) })
        ]
      })
    )
    expect(texts).toHaveLength(places.length * 3)
    expect(texts.filter(text => text.includes(KEY.slice(0, 5)))).toEqual([])
    expect(texts.every(text => text.includes('"city":"xxx'))).toBe(true)
  })

  test('tracestate shows no part of a secret at the cut', async () => {
    const texts = await Promise.all(
      places.map(shown =>
        contextOf({
          traceparent: TRACEPARENT,
          tracestate: `a=${'x'.repeat(509 - shown)},${KEY},b=1`
        })
      )
    )
    expect(texts.filter(text => text.includes(KEY.slice(0, 5)))).toEqual([])
    expect(texts.every(text => text.includes('"tracestate":"a=xxx'))).toBe(true)
  })

  test('a value of one long word keeps what fits', async () => {
    const context = await contextOf({ 'cf-ipcity': 'x'.repeat(5000) })
    expect(context).toContain(`"city":"${'x'.repeat(128)}"`)
  })
})
