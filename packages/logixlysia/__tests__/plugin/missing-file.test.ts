import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { S3Client } from 'bun'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import type { Options } from '../../src'
import { createMemoryTransport } from '../../src/testing'
import type { MemoryRecord } from '../../src/testing'
import { CHILD_PROCESS_TIMEOUT_MS } from '../_helpers/child-process'
import { isElysia2 } from '../_helpers/elysia'
import { runScript } from '../_helpers/run-script'

const packageRoot = path.join(import.meta.dir, '..', '..')
const RESULTS = 'results '

let dir = ''

const at = (name: string): string => path.join(dir, name)

interface Answer {
  body: string
  lines: {
    error?: { code?: string }
    level: string
    message: string
    status: number
  }[]
  status: number
}

// Only a real server opens the file. It runs in a child, since the test runner
// fails on the error Bun reports for a file it cannot open.
const serverScript = `
  import { rmSync, writeFileSync } from 'node:fs'
  import { Elysia, file, status } from 'elysia'
  import { logixlysia } from './src'
  import { createMemoryTransport } from './src/testing'

  const at = name => process.env.FILES + '/' + name
  const open = name => () => Bun.file(at(name))
  const missing = open('missing.txt')
  const load = async () => {
    await Bun.sleep(1)
    return missing()
  }
  const loadFound = async () => status(200, await load())
  const renamed = (name, to) => () => {
    const opened = Bun.file(at(name))
    opened.name = to
    return opened
  }
  writeFileSync(at('shared.txt'), 'shared')
  const shared = Bun.file(at('shared.txt'))

  const routes = {
    '/bun/missing': [missing],
    '/bun/folder': [open('folder')],
    '/bun/locked': [open('locked.txt')],
    '/bun/hello': [open('hello.txt')],
    '/elysia/missing': [() => file(at('missing.txt'))],
    '/elysia/folder': [() => file(at('folder'))],
    '/elysia/hello': [() => file(at('hello.txt'))],
    '/set-404': [({ set }) => {
      set.status = 404
      return missing()
    }],
    '/status-404': [({ status }) => status(404, missing())],
    '/async': [async () => await load()],
    '/unawaited': [({ query }) => query.none ? 'none' : load()],
    '/unawaited-status': [({ query }) => query.none ? 'none' : loadFound()],
    '/ndjson': [({ set }) => {
      set.headers['content-type'] = 'application/x-ndjson'
      return missing()
    }],
    '/ndjson-response': [() => new Response(missing(), {
      headers: { 'content-type': 'application/x-ndjson' }
    })],
    '/shared': [() => shared],
    '/shared-deleted': [() => {
      rmSync(at('shared.txt'))
      return shared
    }],
    '/renamed': [renamed('hello.txt', 'report.txt')],
    '/renamed-to-a-folder': [renamed('hello.txt', at('folder'))],
    '/hook-keeps': [missing, { afterHandle: () => Bun.sleep(1) }],
    '/hook-replaces': [missing, { afterHandle: () => 'replaced' }],
    '/hook-creates': [open('created.txt'), {
      afterHandle: () => writeFileSync(at('created.txt'), 'created')
    }],
    '/hook-throws': [missing, {
      afterHandle: () => {
        throw new Error('boom')
      }
    }],
    '/map-response': [missing, { mapResponse: () => new Response('replaced') }]
  }
  const withRoutes = app => {
    for (const [path, [handler, hook = {}]] of Object.entries(routes)) {
      process.env.ELYSIA_2
        ? app.get(path, hook, handler)
        : app.get(path, handler, hook)
    }
    return app
  }
  const mounts = {
    app: plugin => withRoutes(new Elysia().use(plugin)),
    'app behind a fallback': plugin =>
      withRoutes(
        new Elysia()
          .onError(() => 'fallback')
          .use(plugin)
      ),
    group: plugin =>
      new Elysia().group('', group => withRoutes(group.use(plugin)))
  }

  const results = {}
  for (const [mount, build] of Object.entries(mounts)) {
    writeFileSync(at('shared.txt'), 'shared')
    const transport = createMemoryTransport()
    const plugin = logixlysia({
      config: { showStartupMessage: false, transports: [transport], useTransportsOnly: true }
    })
    const app = build(plugin).listen(0)
    const request = async (path, init) => {
      transport.clear()
      const response = await fetch('http://localhost:' + app.server.port + path, init)
      const body = await response.text()
      await transport.waitFor(() => true)
      await Bun.sleep(5)
      return {
        body: body.slice(0, 40),
        lines: transport.records.map(({ error, level, message, status }) => ({
          error, level, message, status
        })),
        status: response.status
      }
    }
    results[mount] = {}
    for (const path of Object.keys(routes)) {
      results[mount][path] = await request(path)
    }
    results[mount]['a range'] = await request('/bun/missing', {
      headers: { range: 'bytes=0-2' }
    })
    await app.stop(true)
  }
  console.log(${JSON.stringify(RESULTS)} + JSON.stringify(results))
`

type Mount = 'app' | 'app behind a fallback' | 'group'

let results: Record<Mount, Record<string, Answer>>

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'logixlysia-file-'))
  await mkdir(at('folder'))
  await writeFile(at('hello.txt'), 'hello')
  await writeFile(at('locked.txt'), 'locked')
  await chmod(at('locked.txt'), 0)
  const { stderr, stdout } = await runScript(serverScript, {
    cwd: packageRoot,
    env: {
      ...process.env,
      // Elysia 2 takes a route's hooks before its handler.
      ELYSIA_2: isElysia2 ? '1' : '',
      FILES: dir
    } as Record<string, string>
  })
  const line = stdout.split('\n').find(text => text.startsWith(RESULTS))
  if (line === undefined) {
    throw new Error(`the server printed no results: ${stderr}`)
  }
  results = JSON.parse(line.slice(RESULTS.length)) as typeof results
}, CHILD_PROCESS_TIMEOUT_MS)

afterAll(async () => {
  await rm(dir, { force: true, recursive: true })
})

describe('a file returned by a route', () => {
  test.each([
    ['/bun/missing', 'ENOENT', 'missing.txt'],
    ['/bun/folder', 'EISDIR', 'folder'],
    ['/elysia/missing', 'ENOENT', 'missing.txt'],
    ['/elysia/folder', 'EISDIR', 'folder'],
    ['/set-404', 'ENOENT', 'missing.txt'],
    ['/status-404', 'ENOENT', 'missing.txt'],
    ['/async', 'ENOENT', 'missing.txt'],
    ['/unawaited', 'ENOENT', 'missing.txt'],
    ['/unawaited-status', 'ENOENT', 'missing.txt'],
    ['/ndjson', 'ENOENT', 'missing.txt'],
    ['/shared-deleted', 'ENOENT', 'shared.txt'],
    ['/hook-keeps', 'ENOENT', 'missing.txt']
  ])(
    '%s is logged with %s and the status the client got',
    (route, code, name) => {
      const { lines, status } = results.app[route] as Answer

      expect(status).toBeGreaterThanOrEqual(400)
      expect(lines).toEqual([
        {
          error: expect.objectContaining({ code }),
          level: status >= 500 ? 'ERROR' : 'WARNING',
          message: expect.stringContaining(at(name)),
          status
        }
      ])
    }
  )

  test.each([
    ['/bun/hello', 'hello'],
    ['/elysia/hello', 'hello'],
    ['/shared', 'shared'],
    ['/renamed', 'hello'],
    ['/renamed-to-a-folder', 'hello'],
    ['/hook-replaces', 'replaced'],
    ['/hook-creates', 'created'],
    ['/map-response', 'replaced']
  ])('%s is logged as a success', (route, body) => {
    expect(results.app[route]).toEqual({
      body,
      lines: [{ level: 'INFO', message: '', status: 200 }],
      status: 200
    })
  })

  test('a file the handler wrapped in a Response keeps the status it set', () => {
    const { lines, status } = results.app['/ndjson-response'] as Answer

    expect(status).toBeGreaterThanOrEqual(400)
    expect(lines).toEqual([{ level: 'INFO', message: '', status: 200 }])
  })

  // A process that runs as root can read the file.
  test('a file Bun may not read is logged with the status the client got', () => {
    const { lines, status } = results.app['/bun/locked'] as Answer

    expect(lines.map(line => line.status)).toEqual([status])
    expect(lines[0]?.error?.code).toBe(status < 400 ? undefined : 'EACCES')
  })

  test('a range that Elysia refuses keeps its status', () => {
    expect(results.app['a range']).toMatchObject({
      lines: [{ level: 'WARNING', message: '', status: 416 }],
      status: 416
    })
  })

  test('the error of a hook that throws later is the one logged', () => {
    expect(results.app['/hook-throws']).toMatchObject({
      lines: [{ level: 'ERROR', message: 'boom', status: 500 }],
      status: 500
    })
  })

  test('a fallback the plugin does not see is not logged as a missing file', () => {
    const { body, lines, status } = results['app behind a fallback'][
      '/hook-throws'
    ] as Answer

    expect(body).toBe('fallback')
    expect(lines.map(line => line.status)).toEqual([status])
    expect(lines[0]?.error?.code).not.toBe('ENOENT')
  })

  // Elysia 2 runs the plugin's fetch wrapper for a group too.
  test.skipIf(isElysia2)(
    'a missing file inside a group is logged as the handler left it',
    () => {
      expect(results.group['/bun/missing']?.lines).toEqual([
        { level: 'INFO', message: '', status: 200 }
      ])
    }
  )
})

const handled = async (
  open: () => unknown,
  plugin = new Elysia(),
  config: Options['config'] = {}
) => {
  const transport = createMemoryTransport()
  const app = new Elysia()
    .use(
      logixlysia({
        config: {
          transports: [transport],
          useTransportsOnly: true,
          ...config
        }
      })
    )
    .use(plugin)
    .get('/', open)
  await app.handle(new Request('http://localhost/'))
  expect(transport.records).toHaveLength(1)
  return transport.records[0]
}

test('app.handle() logs a file that cannot be sent', async () => {
  const missing = await handled(() => Bun.file(at('missing.txt')))
  expect(missing?.error).toMatchObject({ code: 'ENOENT' })

  const folder = await handled(() => Bun.file(at('folder')))
  expect(folder?.error).toMatchObject({ code: 'EISDIR' })
})

/** What `app.handle()` rejects with for a stream over a file, and the lines. */
const streamFile = async (
  name: string,
  headers: Record<string, string>,
  config: Options['config'] = {}
): Promise<{ failure: unknown; records: readonly MemoryRecord[] }> => {
  const transport = createMemoryTransport()
  const app = new Elysia()
    .use(
      logixlysia({
        config: { transports: [transport], useTransportsOnly: true, ...config }
      })
    )
    .get(
      '/',
      () =>
        new Response(Bun.file(at(name)).stream(), {
          headers: { 'content-type': 'application/x-ndjson' }
        })
    )
  const failure: unknown = await app
    .handle(new Request('http://localhost/', { headers }))
    .catch((error: unknown) => error)
  return { failure, records: transport.records }
}

// Only a request with a `host` counts as one a server received.
describe.each<[string, Record<string, string>]>([
  ['made by hand', {}],
  ['a server received', { host: 'localhost' }]
])(
  'a stream over a file that cannot be opened, for a request %s',
  (_request, headers) => {
    // The server answers 500 to a request that rejects.
    test.each([
      ['missing.txt', 'ENOENT'],
      ['folder', 'EISDIR']
    ])('%s rejects with %s and is logged as a 500', async (name, code) => {
      const { failure, records } = await streamFile(name, headers)

      expect(failure).toMatchObject({ code })
      expect(records).toMatchObject([
        { error: { code }, level: 'ERROR', status: 500 }
      ])
    })

    test('with autoRedact the error does not hold the path', async () => {
      const { records } = await streamFile('missing.txt', headers, {
        autoRedact: true
      })

      expect(records).toMatchObject([
        {
          error: { code: 'ENOENT' },
          message: 'ENOENT: no such file or directory'
        }
      ])
      expect(JSON.stringify(records)).not.toContain('missing.txt')
    })
  }
)

test.each(['missing.txt', 'folder'])(
  'with autoRedact the error for %s does not hold its path',
  async name => {
    const record = await handled(() => Bun.file(at(name)), undefined, {
      autoRedact: true
    })
    expect(record?.message).toMatch(/^E[A-Z]+: [a-z ]+$/u)
    expect(record?.error).toMatchObject({ message: record?.message })
    expect(JSON.stringify(record)).not.toContain(name)
  }
)

test.each<[string, () => unknown]>([
  [
    'an S3 file',
    () =>
      new S3Client({
        accessKeyId: 'id',
        bucket: 'bucket',
        endpoint: 'http://127.0.0.1:1',
        secretAccessKey: 'secret'
      }).file('missing.txt')
  ],
  ['a file descriptor', () => Bun.file(0)],
  ['a File in memory', () => new File(['hello'], 'missing.txt')],
  ['a Blob', () => new Blob(['hello'])]
])('%s is not logged as a missing file', async (_label, open) => {
  const record = await handled(open)

  expect(record?.error).toBeUndefined()
  expect(record?.level).toBe('INFO')
})

test('a value that cannot be read does not change the line', async () => {
  const unreadable = Object.defineProperty({}, 'constructor', {
    get: () => {
      throw new Error('unreadable')
    }
  })

  const mapped = new Elysia()
    .mapResponse(() => new Response('mapped'))
    .as('global')

  expect(await handled(() => unreadable, mapped)).toMatchObject({
    level: 'INFO',
    status: 200
  })
})
