import { afterAll, beforeAll, expect, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Elysia } from 'elysia'
import type { AnyElysia } from 'elysia'
import { logixlysia } from '../../src'
import type { Options } from '../../src/interfaces'
import { createMemoryTransport } from '../../src/testing'
import { layouts } from '../_helpers/layouts'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

let dir = ''
const file = (name: string) => Bun.file(path.join(dir, name))

/** Bun picks a type for each of these, all but the last two when it is asked. */
const BODIES: Record<string, () => BodyInit> = {
  Blob: () => new Blob(['a,b']),
  'Blob with a type': () => new Blob(['a,b'], { type: 'text/plain' }),
  bytes: () => new Uint8Array([1, 2]),
  file: () => file('data.txt'),
  'file without an extension': () => file('data'),
  form: () => new URLSearchParams('a=1'),
  text: () => 'a,b'
}
const names = Object.keys(BODIES)

class Page extends Response {}

/** An app can send more than a plain `Response`. */
const MADE: Record<string, (body?: BodyInit) => Response> = {
  'a Response': body => new Response(body),
  'a Response with a field': body =>
    Object.assign(new Response(body), { kind: 'page' }),
  'one of a subclass': body => new Page(body)
}
const makers = Object.keys(MADE)

/** The ways an app can give the type, next to a `Response` without one. */
const TYPED: Record<string, () => object> = {
  'a Headers': () => new Headers({ 'content-type': 'application/pdf' }),
  'in capitals': () => ({ 'Content-Type': 'application/pdf' }),
  'in lower case': () => ({ 'content-type': 'application/pdf' })
}

const CONFIGS: Record<string, Options['config']> = {
  'a request id': { requestId: true },
  'a response enricher': { enrichers: [{ response: () => ({}) }] },
  'no option': {}
}

beforeAll(async () => {
  dir = await createTempDir()
  await Promise.all(
    ['data', 'data.txt'].map(name => writeFile(path.join(dir, name), 'a,b'))
  )
})

afterAll(async () => {
  await removeTempDir(dir)
})

const routesOf =
  (setHeaders?: () => object) =>
  (app: AnyElysia): AnyElysia =>
    app.get('/:maker/:body', ({ params, set }) => {
      if (setHeaders) {
        Object.assign(set, { headers: setHeaders() })
      }
      const make = MADE[makers[Number(params.maker)] ?? '']
      return make?.(BODIES[names[Number(params.body)] ?? '']?.())
    })

/** The type and the text a client gets of every body. */
const answersOf = async (
  app: AnyElysia,
  { made = ['a Response'], methods = ['GET', 'HEAD'] } = {}
) => {
  app.listen(0)
  try {
    return await Promise.all(
      made.flatMap(maker =>
        names.flatMap((name, index) =>
          methods.map(async method => {
            const url = `/${makers.indexOf(maker)}/${index}`
            const response = await fetch(new URL(url, app.server?.url), {
              method
            })
            return {
              body: await response.text(),
              maker,
              request: `${method} ${name}`,
              status: response.status,
              type: response.headers.get('content-type')
            }
          })
        )
      )
    )
  } finally {
    await app.stop(true)
  }
}

const withPlugin =
  (config: Options['config']): (() => AnyElysia) =>
  () =>
    logixlysia({
      config: {
        ...config,
        transports: [createMemoryTransport()],
        useTransportsOnly: true
      }
    })

test.each(
  layouts.flatMap(([layout, build]) =>
    Object.entries(TYPED).flatMap(([way, setHeaders]) =>
      Object.entries(CONFIGS).map(
        ([option, config]) =>
          [way, option, layout, build, setHeaders, config] as const
      )
    )
  )
)(
  'the type an app writes to set.headers reaches the client: %s, %s, %s',
  async (_way, _option, _layout, build, setHeaders, config) => {
    const start = (plugin: () => AnyElysia) =>
      build({ before: app => app, plugin, routes: routesOf(setHeaders) })
    const asked = { made: makers }
    const answers = await answersOf(start(withPlugin(config)), asked)
    expect(answers).toEqual(
      await answersOf(
        start(() => new Elysia()),
        asked
      )
    )
    expect(answers.map(({ type }) => type)).toContain('application/pdf')
  }
)

// With `aot: false`, in a group and in a sibling module the hooks of the plugin
// read the headers of the `Response`, which makes Bun write a type there.
test.each(
  layouts.filter(
    ([layout]) =>
      !['aot: false', 'group', 'guard', 'sibling modules'].includes(layout)
  )
)(
  'the plugin adds no type to an answer without one, %s',
  async (_layout, build) => {
    const start = (plugin: () => AnyElysia) =>
      build({ before: app => app, plugin, routes: routesOf() })
    // Bun 1.4 gives a HEAD the type of the GET only once the headers were read.
    const asked = { methods: ['GET'] }
    expect(await answersOf(start(withPlugin({})), asked)).toEqual(
      await answersOf(
        start(() => new Elysia()),
        asked
      )
    )
  }
)

// In some layouts Elysia builds a new `Response` to add the id, and Bun 1.3
// gives that one no type of its own.
test.each(layouts)(
  'the type Bun picks stays next to a request id, %s',
  async (_layout, build) => {
    const plugin = withPlugin({ requestId: true })
    const app = build({ before: bare => bare, plugin, routes: routesOf() })
    const answers = await answersOf(app, { methods: ['GET'] })
    const typeOf = (name: string) =>
      answers.find(({ request }) => request === `GET ${name}`)?.type

    expect(typeOf('Blob with a type')).toStartWith('text/plain')
    expect(typeOf('file')).toStartWith('text/plain')
    expect(typeOf('form')).toStartWith('application/x-www-form-urlencoded')
  }
)
