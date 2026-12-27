import { describe, expect, test } from 'bun:test'
import { redact } from '../../src/utils/redact'

const INHERITED = Object.getOwnPropertyNames(Object.prototype)

/** Runs `code` in a process of its own, where it may freeze what it likes. */
const run = (code: string, env: Record<string, string>): string => {
  const { stderr, stdout } = Bun.spawnSync(
    [process.execPath, '-e', `(async () => {${code}})()`],
    { cwd: `${import.meta.dir}/../..`, env: { ...process.env, ...env } }
  )
  return `${stdout}${stderr}`.trim()
}

describe('a field named like one that every object inherits', () => {
  test.each(INHERITED)('%s stays a field when a record is masked', name => {
    const record = JSON.parse(`{"password":"hunter2","${name}":"kept"}`)

    const masked = redact({ context: record }).context

    expect(Object.entries(masked)).toEqual([
      ['password', '[REDACTED]'],
      [name, 'kept']
    ])
    expect(Object.getPrototypeOf(masked)).toBe(Object.prototype)
  })

  test('reaches the line of an app that froze Object.prototype', () => {
    const context = JSON.stringify(
      Object.fromEntries(INHERITED.map(name => [name, 'kept']))
    )
    const output = run(
      `
      const { Elysia } = await import('elysia')
      const { logixlysia } = await import('./src')
      const context = JSON.parse(process.env.CONTEXT)
      Object.freeze(Object.prototype)
      const lines = []
      const app = new Elysia()
        .use(logixlysia({ config: {
          autoRedact: true,
          transports: [{ log: (level, message, meta) => {
            lines.push(Object.entries(meta.context).filter(([, value]) => value === 'kept').length)
          } }],
          useTransportsOnly: true
        } }))
        .get('/', ({ log }) => {
          log.mergeContext(context)
          log.info('hi', { ...context, password: 'hunter2' })
          return 'ok'
        })
      await (await app.handle(new Request('http://localhost/'))).text()
      await new Promise(resolve => setTimeout(resolve, 20))
      console.log(JSON.stringify(lines))
    `,
      { CONTEXT: context }
    )

    expect(output).toBe(`[${INHERITED.length},${INHERITED.length}]`)
  })
})
