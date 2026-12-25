import { beforeAll, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'bun'
import { CHILD_PROCESS_TIMEOUT_MS } from '../_helpers/child-process'
import { isElysia2 } from '../_helpers/elysia'

const packageRoot = path.join(import.meta.dir, '..', '..')
const isRunnable =
  existsSync(path.join(packageRoot, 'dist', 'index.js')) &&
  Bun.which('node') !== null &&
  // The adapter is made for Elysia 1.x.
  !isElysia2

/** Asks for each route twice, over a socket, with a request id on. */
const script = `
  import http from 'node:http'
  import net from 'node:net'
  import { node } from '@elysiajs/node'
  import { Elysia } from 'elysia'
  import { logixlysia } from './dist/index.js'

  const upstream = http.createServer((_request, response) => {
    response.setHeader('set-cookie', ['a=1', 'b=2'])
    response.end('proxied')
  })
  await new Promise(resolve => upstream.listen(0, resolve))

  // The class of undici and node-fetch has this name too, and Elysia goes by it.
  const fromAnotherPackage = () => {
    const { body, headers, status } = new Response('other', { status: 201 })
    return new (class Response {
      body = body
      headers = headers
      status = status
    })()
  }

  const lines = []
  const app = new Elysia({ adapter: node() })
    .use(
      logixlysia({
        config: {
          requestId: true,
          transports: [
            {
              log: (_level, _message, { context, status }) => {
                lines.push({ id: context.requestId, status })
              }
            }
          ],
          useTransportsOnly: true
        }
      })
    )
    .get('/json', () => ({ a: 1 }))
    .get('/other', fromAnotherPackage)
    .get('/proxied', () => fetch('http://localhost:' + upstream.address().port))
    .get('/redirect', () => Response.redirect('http://localhost/json'))

  const probe = net.createServer()
  await new Promise(resolve => probe.listen(0, resolve))
  const { port } = probe.address()
  await new Promise(resolve => probe.close(resolve))
  await new Promise(resolve => app.listen(port, resolve))

  const ask = (method, path) =>
    new Promise((resolve, reject) => {
      const request = http.request({ agent: false, method, path, port }, answer => {
        let body = ''
        answer.on('data', chunk => {
          body += chunk
        })
        answer.on('end', () => resolve({ body, headers: answer.headers, status: answer.statusCode }))
      })
      request.on('error', reject).end()
    })

  const answers = {}
  for (const path of ['/json', '/other', '/proxied', '/redirect']) {
    for (const method of ['HEAD', 'GET']) {
      lines.length = 0
      const { body, headers, status } = await ask(method, path)
      await new Promise(resolve => setTimeout(resolve, 5))
      answers[method + ' ' + path] = {
        body,
        cookies: headers['set-cookie'],
        hasOwnId: lines.map(({ id }) => id === headers['x-request-id']),
        length: headers['content-length'],
        lines: lines.map(line => line.status),
        status
      }
    }
  }
  console.log(JSON.stringify(answers))
  process.exit(0)
`

describe.skipIf(!isRunnable)('answers through @elysiajs/node', () => {
  let answers: Record<string, object> = {}

  beforeAll(() => {
    const { stderr, stdout } = spawnSync(
      ['node', '--input-type=module', '-e', script],
      { cwd: packageRoot, timeout: CHILD_PROCESS_TIMEOUT_MS }
    )
    // Node ends the process when Elysia cannot write into the headers.
    expect(stderr.toString()).toBe('')
    answers = JSON.parse(stdout.toString())
  }, CHILD_PROCESS_TIMEOUT_MS)

  test.each([
    ['/json', 200, '{"a":1}'],
    ['/other', 201, 'other'],
    ['/proxied', 200, 'proxied'],
    ['/redirect', 302, '']
  ])('%s has the id and the status of its line', (route, status, body) => {
    const expected = { hasOwnId: [true], lines: [status], status }
    expect(answers[`GET ${route}`]).toMatchObject({ ...expected, body })
    expect(answers[`HEAD ${route}`]).toMatchObject({ ...expected, body: '' })
  })

  test('an object keeps its content-length', () => {
    expect(answers['GET /json']).toHaveProperty('length', '7')
  })

  test('a proxied answer keeps both its cookies', () => {
    expect(answers['GET /proxied']).toHaveProperty('cookies', ['a=1', 'b=2'])
  })
})
