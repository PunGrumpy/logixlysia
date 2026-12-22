import { describe, expect, test } from 'bun:test'
import {
  deploymentEnricher,
  geoEnricher,
  sizeEnricher,
  traceparentEnricher,
  userAgentEnricher
} from '../../src/enrichers'
import { stubEnv } from '../adapters/helpers'

const requestWith = (headers: Record<string, string>): Request =>
  new Request('http://localhost/', { headers })

const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736'
const SPAN_ID = '00f067aa0ba902b7'

describe('traceparentEnricher', () => {
  const enricher = traceparentEnricher()

  test("records the header's span as the caller's, not the request's", () => {
    const fields = enricher.request?.(
      requestWith({
        traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01'
      })
    )

    expect(fields).toStrictEqual({
      parent_span_id: 'b7ad6b7169203331',
      trace_flags: '01',
      trace_id: '0af7651916cd43dd8448eb211c80319c',
      trace_sampled: true
    })
  })

  test('reports an unsampled trace', () => {
    const fields = enricher.request?.(
      requestWith({ traceparent: `00-${TRACE_ID}-${SPAN_ID}-00` })
    )

    expect(fields?.trace_sampled).toBe(false)
  })

  test('accepts a future version with extra fields', () => {
    const fields = enricher.request?.(
      requestWith({ traceparent: `01-${TRACE_ID}-${SPAN_ID}-01-extra` })
    )

    expect(fields?.trace_id).toBe(TRACE_ID)
  })

  test('rejects version 00 with a trailing field', () => {
    expect(
      enricher.request?.(
        requestWith({ traceparent: `00-${TRACE_ID}-${SPAN_ID}-01-extra` })
      )
    ).toBeUndefined()
  })

  test.each([
    ['no header', {}],
    ['garbage', { traceparent: 'not-a-traceparent' }],
    ['reserved version ff', { traceparent: `ff-${TRACE_ID}-${SPAN_ID}-01` }],
    [
      'all-zero trace id',
      { traceparent: `00-${'0'.repeat(32)}-${SPAN_ID}-01` }
    ],
    [
      'all-zero span id',
      { traceparent: `00-${TRACE_ID}-${'0'.repeat(16)}-01` }
    ],
    [
      'uppercase hex',
      { traceparent: `00-${TRACE_ID.toUpperCase()}-${SPAN_ID}-01` }
    ],
    ['short trace id', { traceparent: `00-abc-${SPAN_ID}-01` }]
  ])('ignores %s', (_label, headers) => {
    expect(enricher.request?.(requestWith(headers))).toBeUndefined()
  })

  test('records tracestate only when asked', () => {
    const headers = {
      traceparent: `00-${TRACE_ID}-${SPAN_ID}-01`,
      tracestate: 'vendor=value'
    }

    expect(
      traceparentEnricher().request?.(requestWith(headers))?.tracestate
    ).toBeUndefined()
    expect(
      traceparentEnricher({ tracestate: true }).request?.(requestWith(headers))
        ?.tracestate
    ).toBe('vendor=value')
  })

  test('truncates an oversized tracestate', () => {
    const fields = traceparentEnricher({ tracestate: true }).request?.(
      requestWith({
        traceparent: `00-${TRACE_ID}-${SPAN_ID}-01`,
        tracestate: `vendor=${'x'.repeat(1000)}`
      })
    )

    expect(String(fields?.tracestate).length).toBe(512)
  })

  test('reads a custom header', () => {
    const fields = traceparentEnricher({ header: 'x-trace' }).request?.(
      requestWith({ 'x-trace': `00-${TRACE_ID}-${SPAN_ID}-01` })
    )

    expect(fields?.trace_id).toBe(TRACE_ID)
  })
})

describe('userAgentEnricher', () => {
  const enricher = userAgentEnricher()

  const parse = (userAgent: string) =>
    enricher.request?.(requestWith({ 'user-agent': userAgent }))?.ua as
      | Record<string, unknown>
      | undefined

  test('adds nothing without a user-agent header', () => {
    expect(enricher.request?.(requestWith({}))).toBeUndefined()
  })

  test('identifies desktop Chrome', () => {
    expect(
      parse(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
      )
    ).toEqual({
      bot: false,
      browser: 'Chrome',
      browserVersion: '131.0.0.0',
      device: 'desktop',
      os: 'macOS'
    })
  })

  test('prefers Edge over the Chrome token it also carries', () => {
    expect(
      parse(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'
      )
    ).toMatchObject({ browser: 'Edge', os: 'Windows' })
  })

  test('identifies Edge on iOS', () => {
    expect(
      parse(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 EdgiOS/131.0.2903.48 Mobile/15E148 Safari/605.1.15'
      )
    ).toMatchObject({
      browser: 'Edge',
      browserVersion: '131.0.2903.48',
      device: 'mobile',
      os: 'iOS'
    })
  })

  test('identifies mobile Safari on iOS', () => {
    expect(
      parse(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
      )
    ).toMatchObject({ browser: 'Safari', device: 'mobile', os: 'iOS' })
  })

  test('treats an iPad as a tablet', () => {
    expect(
      parse('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) Safari/604.1')
    ).toMatchObject({ device: 'tablet', os: 'iOS' })
  })

  test.each([
    'Mozilla/5.0 (Windows NT 10.0; Microsoft Windows 10.0.19045; en-US) PowerShell/7.4.1',
    'Microsoft Office/16.0 (Windows NT 10.0; Microsoft Outlook 16.0.17328; Pro)'
  ])('reports Windows for %s', value => {
    expect(parse(value)?.os).toBe('Windows')
  })

  test.each(['x86_64', 'aarch64'])('identifies a Chromebook on %s', arch => {
    expect(
      parse(
        `Mozilla/5.0 (X11; CrOS ${arch} 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36`
      )
    ).toMatchObject({ browser: 'Chrome', device: 'desktop', os: 'ChromeOS' })
  })

  test('flags a crawler', () => {
    expect(
      parse(
        'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
      )
    ).toMatchObject({ bot: true, device: 'bot' })
  })

  test('falls back to desktop for an unknown agent', () => {
    expect(parse('curl/8.5.0')).toEqual({ bot: false, device: 'desktop' })
  })

  // Matched whole, this header would take seconds, so the bound leaves room
  // for a loaded machine and still catches a parser that reads all of it.
  test('bounds the work on a very long user agent', () => {
    const start = performance.now()
    const fields = parse(`Version/${'1'.repeat(64_000)}`)
    expect(performance.now() - start).toBeLessThan(250)
    expect(fields?.bot).toBe(false)
  })

  test('still parses a normal UA that happens to be long', () => {
    const chrome =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    expect(parse(`${chrome}${' extra/1.0'.repeat(60)}`)).toMatchObject({
      browser: 'Chrome'
    })
  })
})

describe('geoEnricher', () => {
  const enricher = geoEnricher()

  test('adds nothing without platform headers', () => {
    expect(enricher.request?.(requestWith({}))).toBeUndefined()
  })

  test('reads Vercel headers and decodes the city', () => {
    const fields = enricher.request?.(
      requestWith({
        'x-vercel-ip-city': 'S%C3%A3o%20Paulo',
        'x-vercel-ip-country': 'BR',
        'x-vercel-ip-country-region': 'SP',
        'x-vercel-ip-latitude': '-23.5505',
        'x-vercel-ip-longitude': '-46.6333',
        'x-vercel-ip-timezone': 'America/Sao_Paulo'
      })
    )

    expect(fields?.geo).toEqual({
      city: 'São Paulo',
      country: 'BR',
      latitude: -23.5505,
      longitude: -46.6333,
      region: 'SP',
      timezone: 'America/Sao_Paulo'
    })
  })

  test('reads Cloudflare headers', () => {
    const fields = enricher.request?.(
      requestWith({
        'cf-ipcity': 'Bangkok',
        'cf-ipcountry': 'TH',
        'cf-iplatitude': '13.7563',
        'cf-region-code': '10'
      })
    )

    expect(fields?.geo).toEqual({
      city: 'Bangkok',
      country: 'TH',
      latitude: 13.7563,
      region: '10'
    })
  })

  test('decodes the Netlify geo blob', () => {
    const payload = btoa(
      JSON.stringify({
        city: 'Berlin',
        country: { code: 'DE' },
        latitude: 52.52,
        subdivision: { code: 'BE' },
        timezone: 'Europe/Berlin'
      })
    )

    expect(
      enricher.request?.(requestWith({ 'x-nf-geo': payload }))?.geo
    ).toEqual({
      city: 'Berlin',
      country: 'DE',
      latitude: 52.52,
      region: 'BE',
      timezone: 'Europe/Berlin'
    })
  })

  test('ignores an unparseable Netlify blob', () => {
    expect(
      enricher.request?.(requestWith({ 'x-nf-geo': 'not-base64-json' }))
    ).toBeUndefined()
  })

  test('ignores a Netlify blob containing null', () => {
    expect(
      enricher.request?.(requestWith({ 'x-nf-geo': btoa('null') }))
    ).toBeUndefined()
  })

  test('ignores a Netlify blob containing a non-object primitive', () => {
    expect(
      enricher.request?.(requestWith({ 'x-nf-geo': btoa('"string"') }))
    ).toBeUndefined()
    expect(
      enricher.request?.(requestWith({ 'x-nf-geo': btoa('123') }))
    ).toBeUndefined()
  })

  test('ignores Netlify geo fields that are not strings', () => {
    const payload = btoa(
      JSON.stringify({
        city: 5,
        country: { code: 'TH' },
        subdivision: { code: 7 },
        timezone: ['x']
      })
    )

    expect(
      enricher.request?.(requestWith({ 'x-nf-geo': payload }))?.geo
    ).toEqual({ country: 'TH' })
  })

  test('drops a non-numeric coordinate', () => {
    expect(
      enricher.request?.(
        requestWith({
          'x-vercel-ip-country': 'TH',
          'x-vercel-ip-latitude': 'unknown'
        })
      )?.geo
    ).toEqual({ country: 'TH' })
  })

  test('truncates an oversized city header instead of passing it through whole', () => {
    const hugeCity = 'x'.repeat(5000)
    const fields = enricher.request?.(
      requestWith({ 'x-vercel-ip-city': hugeCity })
    )
    expect((fields?.geo as { city: string } | undefined)?.city.length).toBe(128)
  })

  test('drops a country code that is not a short alphanumeric token', () => {
    expect(
      enricher.request?.(requestWith({ 'cf-ipcountry': '<script>' }))
    ).toBeUndefined()
  })

  test('drops an out-of-range latitude', () => {
    expect(
      enricher.request?.(
        requestWith({
          'x-vercel-ip-country': 'TH',
          'x-vercel-ip-latitude': '1e308'
        })
      )?.geo
    ).toEqual({ country: 'TH' })
  })

  test('ignores an oversized Netlify geo header', () => {
    const payload = btoa(
      JSON.stringify({
        city: 'Berlin',
        country: { code: `DE${'x'.repeat(3000)}` }
      })
    )
    expect(
      enricher.request?.(requestWith({ 'x-nf-geo': payload }))
    ).toBeUndefined()
  })
})

describe('sizeEnricher', () => {
  const enricher = sizeEnricher()

  test('reads the request content-length', () => {
    expect(
      enricher.request?.(requestWith({ 'content-length': '1024' }))
    ).toEqual({ requestBytes: 1024 })
  })

  test('adds nothing without a request content-length', () => {
    expect(enricher.request?.(requestWith({}))).toBeUndefined()
  })

  test('reads the response content-length whatever its casing', () => {
    expect(
      enricher.response?.({
        durationMs: 1,
        headers: { 'Content-Length': '2048' },
        request: requestWith({}),
        status: 200
      })
    ).toEqual({ responseBytes: 2048 })
  })

  test('omits the response size when the header is absent', () => {
    expect(
      enricher.response?.({
        durationMs: 1,
        headers: {},
        request: requestWith({}),
        status: 200
      })
    ).toBeUndefined()
  })

  test('rejects a negative or non-numeric length', () => {
    expect(
      enricher.request?.(requestWith({ 'content-length': '-5' }))
    ).toBeUndefined()
    expect(
      enricher.request?.(requestWith({ 'content-length': 'many' }))
    ).toBeUndefined()
  })
})

describe('deploymentEnricher', () => {
  const CLEARED = {
    APP_VERSION: undefined,
    AWS_REGION: undefined,
    CF_PAGES_COMMIT_SHA: undefined,
    COMMIT_SHA: undefined,
    FLY_REGION: undefined,
    GITHUB_SHA: undefined,
    NODE_ENV: undefined,
    RAILWAY_GIT_COMMIT_SHA: undefined,
    RAILWAY_REPLICA_REGION: undefined,
    RENDER_GIT_COMMIT: undefined,
    VERCEL_GIT_COMMIT_SHA: undefined,
    VERCEL_REGION: undefined
  }

  const PLATFORM = {
    APP_VERSION: '1.4.2',
    AWS_REGION: 'eu-west-1',
    GITHUB_SHA: 'abc123',
    NODE_ENV: 'production'
  }

  const withEnv = (
    vars: Record<string, string | undefined>,
    run: () => void
  ): void => {
    const restore = stubEnv({ ...CLEARED, ...vars })
    try {
      run()
    } finally {
      restore()
    }
  }

  const request = new Request('http://localhost/')

  test('reads the environment once at creation', () => {
    withEnv(PLATFORM, () => {
      const enricher = deploymentEnricher()
      const expected = {
        deployment: {
          commit: 'abc123',
          environment: 'production',
          region: 'eu-west-1',
          version: '1.4.2'
        }
      }

      expect(enricher.request?.(request)).toEqual(expected)

      process.env.APP_VERSION = '9.9.9'

      expect(enricher.request?.(request)).toEqual(expected)
    })
  })

  test('options win over the environment', () => {
    withEnv(PLATFORM, () => {
      const enricher = deploymentEnricher({
        commit: 'def456',
        environment: 'staging',
        region: 'iad1',
        version: '2.0.0'
      })

      expect(enricher.request?.(request)).toEqual({
        deployment: {
          commit: 'def456',
          environment: 'staging',
          region: 'iad1',
          version: '2.0.0'
        }
      })
    })
  })

  test('the first commit variable that is set wins', () => {
    const commits = [
      ['COMMIT_SHA', 'sha-generic'],
      ['GITHUB_SHA', 'sha-github'],
      ['VERCEL_GIT_COMMIT_SHA', 'sha-vercel'],
      ['CF_PAGES_COMMIT_SHA', 'sha-pages'],
      ['RAILWAY_GIT_COMMIT_SHA', 'sha-railway'],
      ['RENDER_GIT_COMMIT', 'sha-render']
    ]
    for (const [index, [, expected]] of commits.entries()) {
      withEnv(Object.fromEntries(commits.slice(index)), () => {
        expect(deploymentEnricher().request?.(request)).toEqual({
          deployment: { commit: expected }
        })
      })
    }
  })

  test('the first region variable that is set wins', () => {
    const regions = [
      ['VERCEL_REGION', 'iad1'],
      ['AWS_REGION', 'eu-west-1'],
      ['FLY_REGION', 'ams'],
      ['RAILWAY_REPLICA_REGION', 'us-west2']
    ]
    for (const [index, [, expected]] of regions.entries()) {
      withEnv(Object.fromEntries(regions.slice(index)), () => {
        expect(deploymentEnricher().request?.(request)).toEqual({
          deployment: { region: expected }
        })
      })
    }
  })

  test('omits what is unknown', () => {
    withEnv({ APP_VERSION: '1.4.2' }, () => {
      expect(deploymentEnricher().request?.(request)).toEqual({
        deployment: { version: '1.4.2' }
      })
    })
  })

  test('adds nothing when nothing is known', () => {
    withEnv({}, () => {
      expect(deploymentEnricher().request?.(request)).toBeUndefined()
    })
  })

  test('an empty option or variable counts as unset', () => {
    withEnv({ APP_VERSION: '', NODE_ENV: 'production' }, () => {
      expect(deploymentEnricher({ version: '' }).request?.(request)).toEqual({
        deployment: { environment: 'production' }
      })
    })
    withEnv({ APP_VERSION: '1.4.2' }, () => {
      expect(deploymentEnricher({ version: '' }).request?.(request)).toEqual({
        deployment: { version: '1.4.2' }
      })
    })
  })

  test('one request cannot change the fields of the next', () => {
    withEnv(PLATFORM, () => {
      const enricher = deploymentEnricher()
      const first = enricher.request?.(request)?.deployment as Record<
        string,
        unknown
      >
      first.version = 'changed'

      expect(enricher.request?.(request)?.deployment).toMatchObject({
        version: '1.4.2'
      })
    })
  })
})
