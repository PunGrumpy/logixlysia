import { afterAll, beforeAll, expect, test } from 'bun:test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src'
import { spyConsole } from '../_helpers/console'
import { createTempDir, removeTempDir } from '../_helpers/tmp'

let root = ''
beforeAll(async () => {
  root = await createTempDir()
})
afterAll(async () => {
  await removeTempDir(root)
})

// The runtime prints a frame of the module itself without a function name.
const MODULE_ERROR = `const noUser = new Error('no user')
export const login = () => { throw noUser }`
const FUNCTION_ERROR = `export const login = () => {
  throw new Error('no user')
}`

test.each([
  ['(auth)', 'a module', MODULE_ERROR, 1],
  ['my (old) app', 'a module', MODULE_ERROR, 1],
  ['half(open', 'a module', MODULE_ERROR, 1],
  ['(auth)', 'a function', FUNCTION_ERROR, 2],
  ['my (old) app', 'a function', FUNCTION_ERROR, 2]
])(
  'error.at keeps the folder %s of an error made in %s',
  async (folder, kind, code, line) => {
    const file = path.join(root, kind, folder, 'login.ts')
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, code)
    const { login } = (await import(file)) as { login: () => never }
    const { restore, spies } = spyConsole()
    try {
      const app = new Elysia()
        .use(logixlysia({ config: { useColors: false } }))
        .get('/login', login)
      await app.handle(new Request('http://localhost/login'))

      expect(String(spies.error.mock.calls[0]?.[0])).toContain(
        `error.at  ${file}:${line}:`
      )
    } finally {
      restore()
    }
  }
)
