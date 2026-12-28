import { expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { logixlysia } from '../../src/index'
import { spyConsole } from '../_helpers/console'
import { seededRandom } from '../_helpers/seeded'

const SEEDS = Array.from({ length: 100 }, (_, seed) => seed)

const app = new Elysia()
  .use(
    logixlysia({
      config: {
        customLogFormat: '{pathname} {ip}',
        ip: true,
        showStartupMessage: false
      }
    })
  )
  .get('/:seed', () => 'ok')

test.each(['x-forwarded-for', 'x-real-ip'])(
  '{ip} ends at the first white space or comma in %s',
  async header => {
    const requests = SEEDS.map(seed => {
      const { pick } = seededRandom(seed)
      const address = pick(['203.0.113.7', '2001:db8::7', '203.0.113.7:4711'])
      const gap = pick([' ', '  ', '\t', '\u00A0', ', ', ' , ', ','])
      const added = pick(['GET /health 200', '198.51.100.4', 'ERROR'])
      return { line: `/${seed} ${address}`, value: `${address}${gap}${added}` }
    })

    const { restore, spies } = spyConsole()
    try {
      await Promise.all(
        requests.map(({ value }, seed) =>
          app.handle(
            new Request(`http://localhost/${seed}`, {
              headers: { [header]: value }
            })
          )
        )
      )
    } finally {
      restore()
    }

    const lines = spies.info.mock.calls.map(([line]) => String(line))
    expect(lines.toSorted()).toEqual(
      requests.map(({ line }) => line).toSorted()
    )
  }
)
