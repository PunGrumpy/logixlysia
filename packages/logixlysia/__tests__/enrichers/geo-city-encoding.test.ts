import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { connect } from 'node:net'
import { geoEnricher } from '../../src/enrichers'

const enricher = geoEnricher()

const cityOf = (header: string, value: string): unknown => {
  const request = new Request('http://localhost/', {
    headers: { [header]: value }
  })
  return enricher.request?.(request)?.geo
}

describe('geoEnricher city encoding from a socket', () => {
  let server: ReturnType<typeof Bun.serve>

  beforeAll(() => {
    server = Bun.serve({
      fetch: request => Response.json(enricher.request?.(request) ?? null),
      hostname: '127.0.0.1',
      port: 0
    })
  })

  afterAll(async () => {
    await server.stop(true)
  })

  /** `fetch` refuses such a header value, so the bytes are written by hand. */
  const send = async (city: Buffer): Promise<unknown> => {
    const socket = connect(Number(server.port), '127.0.0.1')
    socket.write(
      Buffer.concat([
        Buffer.from(
          'GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\ncf-ipcity: '
        ),
        city,
        Buffer.from('\r\n\r\n')
      ])
    )
    const chunks: Buffer[] = []
    for await (const chunk of socket) {
      chunks.push(chunk as Buffer)
    }
    const [, body = ''] = Buffer.concat(chunks).toString().split('\r\n\r\n')
    return JSON.parse(body)
  }

  test.each(['São Paulo', 'กรุงเทพ'])('reads %s sent as UTF-8', async city => {
    expect(await send(Buffer.from(city))).toEqual({ geo: { city } })
  })

  test('keeps a Latin-1 value that is not UTF-8', async () => {
    expect(await send(Buffer.from('São', 'latin1'))).toEqual({
      geo: { city: 'São' }
    })
  })
})

describe('geoEnricher city encoding', () => {
  test('decodes a percent-encoded city', () => {
    expect(cityOf('x-vercel-ip-city', 'S%C3%A3o%20Paulo')).toEqual({
      city: 'São Paulo'
    })
  })

  test('keeps the UTF-8 city when it holds a percent sign of its own', () => {
    const raw = Buffer.from('São 100%').toString('latin1')
    expect(cityOf('cf-ipcity', raw)).toEqual({ city: 'São 100%' })
  })

  test('keeps a city a server has already decoded', () => {
    // `new Request` rejects such a value, so the headers are a plain map.
    const request = {
      headers: new Map([['cf-ipcity', 'Ã£ กรุงเทพ']])
    } as unknown as Request
    expect(enricher.request?.(request)).toEqual({ geo: { city: 'Ã£ กรุงเทพ' } })
  })

  test('cuts after decoding, so 128 characters of UTF-8 are kept', () => {
    const raw = Buffer.from('ก'.repeat(200)).toString('latin1')
    expect(cityOf('cf-ipcity', raw)).toEqual({ city: 'ก'.repeat(128) })
  })

  test('does not cut a surrogate pair in half', () => {
    const city = encodeURIComponent(`${'x'.repeat(127)}𠮷`)
    expect(cityOf('x-vercel-ip-city', city)).toEqual({ city: 'x'.repeat(127) })
  })

  test('keeps a surrogate pair that ends at the limit', () => {
    const city = `${'x'.repeat(126)}𠮷`
    expect(cityOf('x-vercel-ip-city', encodeURIComponent(`${city}y`))).toEqual({
      city
    })
  })
})
