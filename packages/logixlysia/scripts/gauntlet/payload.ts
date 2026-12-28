/** What a handler logs: secrets that must be masked, and values that are hard to read. */

const CANARY = 'cnryQ7x2Kf9sLw'
const IP4 = '203.0.113.77'
const IP6 = '2001:db8::77'
const CARD = '4242424242424242'
/** Never planted as a card, so it may show. */
const OTHER_CARD = '4111111111111111'
const EMAIL = 'cnry@leak.example'
/** What a value turns into after it was logged: no sink may show it. */
const STALE = 'stalevalue'
export const STALE_TIME = 999_999_999_999

/** A path of the server's own, which a redacted line must not show. */
export const MISSING_FILE = '/nonexistent/gauntlet'

export const FORBIDDEN = [CANARY, IP4, IP6, CARD, EMAIL, STALE, MISSING_FILE]
/** `STALE_TIME` as a date, in seconds, and in milliseconds or nanoseconds. */
export const STALE_TIME_TEXT = /2001-09-09|999999999\.?9/u

const fail = (): never => {
  throw new Error('hostile')
}

export const revoked = (): object => {
  const { proxy, revoke } = Proxy.revocable({}, {})
  revoke()
  return proxy
}

const errorOf = (message: string, fields: object = {}): Error =>
  Object.assign(new Error(message), fields)

/** Each hides a secret in a place `autoRedact` promises to look. */
export const SECRETS: Record<string, () => unknown> = {
  aggregate: () => new AggregateError([errorOf(`password=${CANARY}`)], 'many'),
  bearer: () => `sent Bearer ${CANARY}${CANARY} to it`,
  boxed: () => ({ text: new Object(`/cb?token=${CANARY}`) as unknown }),
  card: () => `card ${CARD} declined`,
  cause: () => errorOf('outer', { cause: errorOf(`token=${CANARY}`) }),
  cvc: () => ({ cvc: CANARY, passphrase: CANARY }),
  dotted: () => ({
    'http.request.header.cookie': CANARY,
    'payment[cvv]': CANARY,
    'token[0]': CANARY
  }),
  email: () => `mail ${EMAIL} now`,
  errorJson: () => errorOf(`{"client_secret":"${CANARY}"}`),
  errorText: () => errorOf(`login failed: password=${CANARY} for bob`),
  form: () => `password=${CANARY}&user=bob`,
  fragment: () => `https://host.example/cb?x=1#access_token=${CANARY}&b=2`,
  ip4: () => `from ${IP4} today`,
  ip4Url: () => `see http://${IP4}/admin`,
  ip6Url: () => new URL(`http://[${IP6}]/x`),
  joined: () => ({
    PGPASSWORD: CANARY,
    accesstoken: CANARY,
    password2: CANARY
  }),
  keys: () => ({ deep: [{ APIKey: CANARY, apiKey: CANARY }], secret: CANARY }),
  mailto: () => new URL(`mailto:${EMAIL}`),
  oddMessage: () => ({ error: { message: { password: CANARY } } }),
  path: () => `/a;jsessionid=${CANARY}/b`,
  query: () => `https://host.example/a?token=${CANARY}&b=1`,
  toJson: () =>
    errorOf('axios', {
      toJSON: () => ({ config: { password: CANARY }, message: 'axios' })
    }),
  toJsonText: () =>
    errorOf('axios', { toJSON: () => ({ message: `password=${CANARY}` }) }),
  urlPassword: () => `at https://user:p@${CANARY}@host.example/path`,
  urlUser: () => new URL(`https://user:${CANARY}@host.example/path`)
}

/** What `autoRedact` must leave readable, and the text that shows it did. */
export const KEPT: [() => object, string][] = [
  [() => ({ trace_id: OTHER_CARD.repeat(2) }), OTHER_CARD.repeat(2)],
  [() => ({ 'dd.trace_id': OTHER_CARD }), `"dd.trace_id":"${OTHER_CARD}"`],
  [() => ({ orderId: 4_111_111_111_111 }), '4111111111111'],
  [() => ({ token: true }), '"token":true'],
  [() => ({ at: 1_767_225_600_123 }), '1767225600123']
]

export interface Odd {
  /** Changes what the caller passed, after it was logged. */
  mutate?: () => void
  value: unknown
}

export const ODD: Record<string, () => Odd> = {
  bigint: () => ({ value: { big: 10n, call: fail, symbol: Symbol('s') } }),
  circular: () => {
    const loop: Record<string, unknown> = {}
    loop.self = loop
    return { value: loop }
  },
  date: () => {
    const value = new Date()
    return {
      mutate: () => {
        value.setTime(STALE_TIME)
      },
      value
    }
  },
  getter: () => ({
    value: Object.defineProperty({}, 'bad', { enumerable: true, get: fail })
  }),
  invalidDate: () => ({ value: new Date(Number.NaN) }),
  lines: () => ({ value: 'a\u0085b\u2028c\nd' }),
  map: () => ({ value: new Map([['k', new Set([1])]]) }),
  nested: () => {
    const value = { list: ['fresh'], name: 'fresh' }
    return {
      mutate: () => {
        value.name = STALE
        value.list.push(STALE)
      },
      value
    }
  },
  proto: () => ({
    value: JSON.parse('{"__proto__":{"polluted":true},"constructor":1}')
  }),
  revoked: () => ({ value: revoked() }),
  toJson: () => ({ value: { toJSON: fail } }),
  trap: () => ({ value: new Proxy({ a: 1 }, { get: fail, ownKeys: fail }) })
}

/** What a handler or a stream throws, besides an `Error`. */
export const THROWN: Record<string, () => unknown> = {
  error: () => new Error('boom'),
  noMessage: () => errorOf('', { message: { odd: 1 } }),
  object: () => ({ message: 'plain' }),
  secret: () => errorOf(`db: password=${CANARY}`),
  text: () => 'text',
  undefined: () => ([] as unknown[])[0]
}
