// Serves real HTTP requests through the built package on Node with Elysia's
// Node adapter, so CI proves the `engines.node` promise, not only Bun.
import assert from 'node:assert/strict'
import { node } from '@elysiajs/node'
import { Elysia } from 'elysia'
import { logixlysia } from 'logixlysia'

const port = Number(process.env.SMOKE_PORT ?? 3917)
const records = []

const app = new Elysia({ adapter: node() })
  .use(
    logixlysia({
      config: {
        disableFileLogging: true,
        disableInternalLogger: true,
        showStartupMessage: false,
        transports: [
          {
            log: (level, message, meta) => {
              records.push({ level, message, meta })
            }
          }
        ],
        useAsyncLocalStorage: true
      }
    })
  )
  .get('/users/:id', ({ log }) => {
    log.info('handled')
    log.fork('background', child => {
      child.info('in fork')
    })
    return 'ok'
  })
  .get('/boom', () => {
    throw new Error('boom')
  })

const listening = Promise.withResolvers()
app.listen(port, listening.resolve)
const server = await listening.promise

const get = async path => {
  const response = await fetch(`http://127.0.0.1:${port}${path}`)
  return { body: await response.text(), status: response.status }
}

const lineFor = (level, path, status) =>
  records.find(
    record =>
      record.level === level &&
      record.meta?.status === status &&
      new URL(record.meta.request.url).pathname === path
  )

const forkLine = () =>
  records.find(
    record =>
      record.message === 'in fork' &&
      record.meta?.context?.parentRequest?.path === '/users/1'
  )

// Lines are written after the response, so poll for them.
const settled = predicate => {
  const { promise, resolve } = Promise.withResolvers()
  const deadline = Date.now() + 2000
  const timer = setInterval(() => {
    if (predicate() || Date.now() >= deadline) {
      clearInterval(timer)
      resolve()
    }
  }, 10)
  return promise
}

try {
  assert.deepEqual(await get('/users/1'), { body: 'ok', status: 200 })
  const boom = await get('/boom')
  assert.equal(boom.status, 500)
  const missing = await get('/missing')
  assert.equal(missing.status, 404)

  await settled(
    () =>
      lineFor('INFO', '/users/1', 200) !== undefined &&
      lineFor('ERROR', '/boom', 500) !== undefined &&
      lineFor('WARNING', '/missing', 404) !== undefined &&
      forkLine() !== undefined
  )
  const report = JSON.stringify(records)
  assert.equal(
    lineFor('INFO', '/users/1', 200)?.meta.request.route,
    '/users/:id',
    report
  )
  assert.ok(lineFor('ERROR', '/boom', 500), report)
  assert.ok(lineFor('WARNING', '/missing', 404), report)
  assert.ok(forkLine(), report)
} finally {
  await server.stop()
}

process.stdout.write(`node smoke passed on ${process.version}\n`)
