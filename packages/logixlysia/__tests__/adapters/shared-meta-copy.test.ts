import { expect, test } from 'bun:test'
import { createAxiomTransport } from '../../src/axiom'
import { createHttpTransport } from '../../src/http'
import type { Options, Transport } from '../../src/interfaces'
import { logToTransports } from '../../src/output'
import { stubFetch } from './helpers'

const batching = { flushIntervalMs: 60_000, onError: () => {} }

const axiom = (dataset: string) =>
  createAxiomTransport({ ...batching, dataset, apiKey: 'test-key' })

const handOut = (
  transports: NonNullable<NonNullable<Options['config']>['transports']>,
  data: Record<string, unknown>,
  onError?: NonNullable<Options['config']>['onError']
) => {
  logToTransports({
    data,
    level: 'INFO',
    options: { config: { onError, transports } },
    precomputed: {},
    request: new Request('http://localhost/'),
    store: { beforeTime: 0n }
  } as unknown as Parameters<typeof logToTransports>[0])
}

test('one record is copied once for every built-in transport', async () => {
  const fetch = stubFetch()
  const transports = [axiom('one'), axiom('two'), axiom('three')]
  let copies = 0
  const value = {
    toJSON: () => {
      copies += 1
      return 'read'
    }
  }
  try {
    handOut(transports, { value })
    expect(copies).toBe(1)

    handOut(transports, { value })
    expect(copies).toBe(2)

    await Promise.all(transports.map(transport => transport.flush()))
    const bodies = fetch.calls.map(call => JSON.parse(String(call.body)))
    expect(bodies).toHaveLength(3)
    for (const body of bodies) {
      expect(body).toMatchObject([{ value: 'read' }, { value: 'read' }])
    }
  } finally {
    fetch.restore()
  }
})

test('a body function that changes its entries does not reach another transport', async () => {
  const fetch = stubFetch()
  const custom = createHttpTransport({
    body: entries => {
      for (const entry of entries) {
        entry.meta.state = 'changed by body'
      }
      return 'custom'
    },
    headers: {},
    name: 'Custom',
    options: batching,
    url: 'https://ingest.example/v1'
  })
  const before = axiom('before')
  const after = axiom('after')
  try {
    handOut([before, custom, after], { state: 'as logged' })
    await custom.flush()
    await Promise.all([before.flush(), after.flush()])
    const bodies = fetch.calls
      .map(call => String(call.body))
      .filter(body => body !== 'custom')
    expect(bodies).toHaveLength(2)
    for (const body of bodies) {
      expect(JSON.parse(body)).toMatchObject([{ state: 'as logged' }])
    }
  } finally {
    fetch.restore()
  }
})

test('a transport that logs while it is handed a record mixes neither record', async () => {
  const fetch = stubFetch()
  const before = axiom('before')
  const after = axiom('after')
  let nested = false
  const logsToo = {
    log: () => {
      if (!nested) {
        nested = true
        handOut(transports, { state: 'inner' })
      }
    }
  }
  const transports = [before, logsToo, after]
  try {
    handOut(transports, { state: 'outer' })
    await Promise.all([before.flush(), after.flush()])
    const states = fetch.calls.map(call =>
      (JSON.parse(String(call.body)) as { state: string }[]).map(
        entry => entry.state
      )
    )
    expect(states).toEqual([
      ['outer', 'inner'],
      ['inner', 'outer']
    ])
  } finally {
    fetch.restore()
  }
})

test('a wrapper that edits a record before it passes it on is obeyed', async () => {
  const fetch = stubFetch()
  const before = axiom('before')
  const behind = axiom('behind')
  const withoutToken: Transport = {
    log: (level, message, meta, details) => {
      if (meta) {
        delete meta.token
      }
      behind.log(level, message, meta, details)
    }
  }
  try {
    handOut([before, withoutToken], { state: 'as logged', token: 'planted' })
    await before.flush()
    await behind.flush()
    const [, passedOn] = fetch.calls.map(call => String(call.body))
    expect(passedOn).toContain('as logged')
    expect(passedOn).not.toContain('planted')
  } finally {
    fetch.restore()
  }
})

test('a transport whose minLevel throws is reported and the next one still logs', () => {
  const reported: unknown[] = []
  const logged: string[] = []
  const failing: Transport = {
    log: () => {},
    get minLevel(): 'INFO' {
      throw new Error('no level')
    }
  }
  const next: Transport = {
    log: level => {
      logged.push(level)
    }
  }
  handOut([failing, next], {}, ({ error }) => reported.push(error))
  expect(reported).toEqual([new Error('no level')])
  expect(logged).toEqual(['INFO'])
})
