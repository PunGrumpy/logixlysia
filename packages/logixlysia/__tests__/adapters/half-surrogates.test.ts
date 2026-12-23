import { expect, test } from 'bun:test'
import { seededRandom } from '../_helpers/seeded'
import { everyAdapter } from './every-adapter'
import { stubFetch } from './helpers'

/*
 * A client can put half of a surrogate pair in a JSON string, as "\ud83d".
 * Written back as that escape it makes serde_json, for one, refuse the whole
 * document, so one request could cost every other record in its batch.
 */

const HALF = /\\ud[89a-f][\da-f]{2}/iu

/** Text of whole and broken pairs, of escapes that only look like one, and of quotes. */
const hostileText = (seed: number): string => {
  const random = seededRandom(seed)
  const pieces = Array.from({ length: 1 + random.upTo(12) }, () =>
    random.pick([
      '\uD83D',
      '\uDE00',
      '\u{1F600}',
      String.raw`\ue83d`,
      '\\',
      '"',
      '\n',
      'ก',
      'a'
    ])
  )
  return pieces.join('')
}

/** What a UTF-8 encoder makes of it: U+FFFD for each half. */
const wellFormed = (text: string): string => Buffer.from(text).toString()

test.each([1, 2, 3, 4, 5, 6, 7, 8])(
  'seed %i: no adapter sends half a surrogate pair, and the rest of the text is unchanged',
  async seed => {
    const text = hostileText(seed)
    const stub = stubFetch()
    try {
      const sent = Object.entries(everyAdapter()).map(
        async ([name, transport]) => {
          transport.log('INFO', text, { context: { [text]: text }, text })
          await transport.flush()
          return name
        }
      )
      await Promise.all(sent)

      const bodies = stub.calls.map(call => call.body)
      expect(bodies).toHaveLength(sent.length)
      for (const body of bodies) {
        expect(body).not.toMatch(HALF)
        const once = JSON.stringify(wellFormed(text)).slice(1, -1)
        const twice = JSON.stringify(once).slice(1, -1)
        expect(body.includes(once) || body.includes(twice)).toBe(true)
      }
    } finally {
      stub.restore()
    }
  }
)
