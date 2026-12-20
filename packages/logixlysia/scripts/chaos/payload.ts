import type { Rng } from './sim'

/**
 * Every record is told apart by the tokens in its text: `m` a line, `q` a
 * request, `c` a piece of context. A year from 3000 on is a token too, for
 * Dates. `c0_` and a year from 4000 on are written by a mutation that comes
 * after the log call, so no record may hold them.
 */
const TOKEN = /(?<![a-z])[cmq]\d+_|[34]\d{3}-01-01/gu
const STALE = 'c0_'

export const tokensOf = (text: string): string[] =>
  [...new Set(text.match(TOKEN))].toSorted()

let nextToken = 1
export const token = (kind: 'c' | 'm' | 'q'): string => {
  nextToken += 1
  return `${kind}${nextToken}_`
}

/** Values that must never reach a sink of an app that redacts. */
export const secrets = new Set<string>([
  '203.0.113.77',
  '4111 1111 1111 1111',
  'GB82WEST12345698765432'
])
const secret = (): string => {
  nextToken += 1
  const value = `zs${nextToken}x`
  secrets.add(value)
  return value
}

export const resetTokens = (): void => {
  nextToken = 1
  secrets.clear()
  for (const value of [
    '203.0.113.77',
    '4111 1111 1111 1111',
    'GB82WEST12345698765432'
  ]) {
    secrets.add(value)
  }
}

/** Text with a secret in it that the built-in value patterns cover. */
export const secretText = (rng: Rng): string =>
  rng.pick([
    () => `mail ${secret()}@example.com now`,
    () => `jwt eyJhbGciOiJub25lIn0.eyJ${secret()}.${secret()}sig`,
    () => `Authorization: Bearer ${secret()}abcdefgh1`,
    () => `see https://u:${secret()}@db.example.com/x`,
    () => `cb /next?token=${secret()}&ok=1`,
    () => `page;jsessionid=${secret()}`,
    () => `key sk-ant-api03-${secret()}${'a1'.repeat(45)}AA`,
    () => `id cust_${secret()}`,
    () => `-----BEGIN PRIVATE KEY-----\n${secret()}\n-----END PRIVATE KEY-----`,
    () => 'from 203.0.113.77 today',
    () => 'card 4111 1111 1111 1111 ok',
    () => 'iban GB82WEST12345698765432 ok'
  ])()

interface Payload {
  /** Changes what the caller passed, after it was logged. */
  mutate?: () => unknown
  tokens: string[]
  value: Record<string, unknown>
}

export const revoked = (): object => {
  const { proxy, revoke } = Proxy.revocable({}, {})
  revoke()
  return proxy
}

export const throwing = (): never => {
  throw new Error('hostile')
}

/**
 * Hostile values sit one level down: a getter at the top of a context, or any
 * of them in a line that sampling holds, costs the line, which src reports.
 */
export const payload = (rng: Rng, held: boolean): Payload => {
  const ok = token('c')
  const build = rng.pick<() => Payload>([
    () => ({ tokens: [ok], value: { ok } }),
    () => {
      const nest = { list: [1, { ok }], ok }
      return {
        mutate: () => {
          nest.ok = STALE
          nest.list.push(STALE as never)
        },
        tokens: [ok],
        value: { nest }
      }
    },
    () => {
      nextToken += 1
      const at = new Date(Date.UTC(3000 + (nextToken % 1000), 0, 1, 12))
      const [day = ''] = at.toISOString().split('T')
      return {
        // A line that sampling holds keeps the Date itself, a known limit.
        mutate: held ? undefined : () => at.setUTCFullYear(4000),
        tokens: [ok, day],
        value: { at, ok }
      }
    },
    () => ({ tokens: [ok], value: { at: new Date(Number.NaN), ok } }),
    () => ({
      tokens: [ok],
      value: {
        box: held
          ? { ok }
          : Object.defineProperty({ ok }, 'bad', {
              enumerable: true,
              get: throwing
            })
      }
    }),
    () => ({ tokens: [ok], value: { bad: held ? null : revoked(), ok } }),
    () => ({
      tokens: [ok],
      value: { bad: { toJSON: throwing }, big: 10n, ok }
    }),
    () => {
      const loop: Record<string, unknown> = { ok }
      loop.self = loop
      return { tokens: [ok], value: { loop } }
    },
    () => ({ tokens: [ok], value: { box: { tags: new Map([['ok', ok]]) } } }),
    () => ({ tokens: [ok], value: { ok, password: secret() } }),
    () => ({
      tokens: [ok],
      value: {
        ok,
        user: { apiKey: secret(), list: [{ accessToken: secret() }] }
      }
    }),
    () => ({ tokens: [ok], value: { note: secretText(rng), ok } }),
    () => ({ tokens: [ok], value: { badge: secret(), ok } })
  ])
  return build()
}

/** Something a handler throws, and the token its line shows, if any. */
export const thrown = (rng: Rng): { tokens: string[]; value: unknown } => {
  const ok = token('c')
  return rng.pick<() => { tokens: string[]; value: unknown }>([
    () => ({ tokens: [ok], value: new Error(`boom ${ok}`) }),
    () => ({
      tokens: [ok],
      value: new Error(`boom ${ok} ${secretText(rng)}`, {
        cause: new Error(secretText(rng))
      })
    }),
    () => ({
      tokens: [ok],
      value: Object.assign(new Error(`typed ${ok}`), {
        internal: { password: secret() },
        status: rng.pick([402, 503])
      })
    }),
    () => ({
      tokens: [ok],
      value: { message: `plain ${ok}`, token: secret() }
    }),
    () => ({ tokens: [ok], value: `text ${ok}` })
  ])()
}

/**
 * Values that are hard to read. A getter that throws on a thrown value is left
 * out: it costs the line, which src reports and the plans accept.
 */
export const hostileThrown = (rng: Rng): unknown =>
  rng.pick<() => unknown>([revoked, () => null, () => undefined as unknown])()

/** Plain text of any value, read without the code under test. */
export const describe = (value: unknown, seen: unknown[] = []): string => {
  if (typeof value !== 'object' || value === null) {
    return typeof value === 'bigint'
      ? `${value}`
      : (JSON.stringify(value) ?? '')
  }
  if (seen.includes(value) || seen.length > 12) {
    return '"…"'
  }
  try {
    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? 'null' : `"${value.toISOString()}"`
    }
    const keys = value instanceof Error ? ['message', 'name', 'cause'] : []
    const entries =
      value instanceof Map
        ? [...value]
        : [...new Set([...Object.keys(value), ...keys])].map(key => {
            try {
              return [key, Reflect.get(value, key)] as const
            } catch {
              return [key, '…'] as const
            }
          })
    const parts = entries.map(
      ([key, item]) => `"${String(key)}":${describe(item, [...seen, value])}`
    )
    return `{${parts.join(',')}}`
  } catch {
    return '"…"'
  }
}
