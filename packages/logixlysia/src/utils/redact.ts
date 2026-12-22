import { stringifyForLog } from './json'
import { jobPath, jobUrl, markJobCopy } from './synthetic-request'
import {
  CIRCULAR_TEXT,
  DEPTH_TEXT,
  readOrUnserializable,
  UNSERIALIZABLE_TEXT
} from './unserializable'

export const REDACTED_TEXT = '[REDACTED]'
const REGEX_SYNTAX_REGEX = /[\\^$.*+?()[\]{}|]/gu
/**
 * `REDACTED_TEXT` as a pattern. Its `[` is outside every token alphabet below,
 * so where a pattern takes either the marker or a token character, only one
 * of the two can match at each position.
 */
const REDACTED_SOURCE = REDACTED_TEXT.replaceAll(
  REGEX_SYNTAX_REGEX,
  String.raw`\$&`
)

// Local part ≤64, domain ≤253, TLD 2–63 (RFC 5321 / 1035-ish limits; bounded to avoid ReDoS)
const EMAIL_REGEX =
  /[a-zA-Z0-9._%+-]{1,64}@[a-zA-Z0-9.-]{1,253}\.[a-zA-Z]{2,63}/gu
const IPV4_SOURCE = String.raw`(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?![\w.])`
/** After a `/` it is a version, as in `Chrome/120.0.0.0`. */
const IPV4_REGEX = new RegExp(String.raw`(?<![\w/.])${IPV4_SOURCE}`, 'gu')
/**
 * The host of a URL, which does follow a `/`. A pattern of its own, because
 * telling the two apart in the lookbehind above slows every stack trace.
 */
const URL_IPV4_REGEX = new RegExp(`://${IPV4_SOURCE}`, 'gu')
const IPV6_REGEX =
  /(?<![\w:])(?:(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,7}:(?:[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{1,4}){0,6})?|::(?:[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{1,4}){0,6}))(?![\w:])/gu
/**
 * A whole run of digit groups, however long, with any separators after it. A
 * pattern that stops at the first 13 digits it can take cuts a card written
 * one digit at a time short, and starts in the number written before a card
 * instead of at the card. One character class, because a repeated group keeps
 * a backtrack entry per digit and gives up on a very long run.
 */
const DIGIT_RUN_REGEX = /\b\d[\d -]*/gu
/**
 * Word boundaries on both ends, so the text on each side of a UUID starts and
 * ends outside a word and a digit run cut there is cut where it would end.
 */
const UUID_REGEX =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/giu
const DIGIT_DOT_DIGIT_REGEX = /\d\.\d/u
const WORD_CHAR_REGEX = /\w/u
const DIGIT_GROUP_REGEX = /\d+/gu
/**
 * Starts only where a token can start: after a character outside the token
 * alphabet. Otherwise every `eyJ` inside a long run is a start position whose
 * scan runs to the end of the run, which is quadratic in the run's length.
 * The signature may start with a marker: a provider key there is masked
 * before this runs, and the rest is still a secret. A marker further in is
 * another value that ran into the token, and the token ends before it.
 */
const JWT_REGEX = new RegExp(
  String.raw`(?<![\w-])eyJ[\w-]+\.eyJ[\w-]+\.(?:${REDACTED_SOURCE}[\w-]*|[\w-]+)`,
  'gu'
)
/**
 * `name=` after `?`, `&`, `;` or `#`, so a path parameter
 * (`/page;jsessionid=…`) and a fragment (`#access_token=…`) are read like a
 * query. A query name may hold `/` (`?config/db.password=…`), but a name after
 * `#` or `;` may not, so a hash route or a URL after a `;` is not read as one.
 * The name is read in a lookahead and matched again by reference, so the
 * pattern never gives characters back. JavaScriptCore takes quadratic time to
 * do that in text outside Latin-1, such as a long Thai word.
 * The value is left out of the match: a harmless value can hold a whole URL
 * with its own query (`?next=/cb?token=…`), so the scan goes on right after
 * `=`.
 */
const QUERY_NAME_REGEX =
  /(?:[?&](?=(?<name>[^\s=&;#?"'<>]+))\k<name>|[;#](?=(?<pathName>[^\s=&;#?"'<>/]+))\k<pathName>)=/gu
/**
 * The first name of form pairs (`grant_type=…&client_secret=…`), which has
 * no separator before it. Only checked in text that holds a `&`. A field
 * name holds no `/` or `:`, so a URL that starts the text is not read as one.
 */
const FORM_FIRST_NAME_REGEX = /^(?=(?<name>[^\s=&;#?"'<>/:]+))\k<name>=/u
const PAIR_SEPARATOR_REGEX = /[?&;#]/u
/**
 * A sensitive value, read from right after its `=` up to the next separator.
 * It keeps `?`, so `?token=abc?def` is masked whole, and `'`, which a URL may
 * hold unescaped. It leaves out `"` and angle brackets, which a URL never
 * holds unescaped, so a URL quoted in JSON or HTML keeps its closing quote.
 */
const QUERY_VALUE_REGEX = /[^\s&;#"<>]*/uy
/**
 * The value of a `;name=` path parameter, one that sits before any `?` or `#`
 * of its token. A path parameter's value can hold `&`, so it ends at the next
 * `;`, `/` or `#` instead. Like a query value it keeps `?`.
 */
const PATH_PARAMETER_VALUE_REGEX = /[^\s;/#"<>]*/uy
/** Whitespace starts a new token, and a `?` or `#` ends a token's path. */
const TOKEN_MARK_REGEX = /[\s?#]/gu
const URL_AUTHORITY_MARK = '://'
/** What ends the authority of a URL in free text, its `user:password@host:port`. */
const URL_AUTHORITY_END_REGEX = /[\s/?#]/gu
/**
 * What ends the host of a URL in JSON, in HTML or before a pair, whose value
 * may hold an `@`: `amqp://u:p@h;password=a@b`. The name is read as in
 * `QUERY_NAME_REGEX`.
 */
const URL_HOST_END_REGEX = /["<>]|[;&](?=(?<name>[^\s=&;"<>@]*))\k<name>=/gu
/**
 * A port that ends a JSON string, when another string starts before any `@`.
 * The text between is read as a name is in `QUERY_NAME_REGEX`.
 */
const URL_JSON_PORT_REGEX =
  /^\d{1,5}\\*"[,:}\]](?=(?<between>[^"@]*))\k<between>"/u
const URL_SCHEME_LETTER_REGEX = /[a-z]/iu
const URL_SCHEME_MARK_REGEX = /[\d+.-]/u
const HTTP_TOKEN_CHAR_SOURCE = String.raw`[\w\-.~+/]`
const HTTP_TOKEN_MIN_LENGTH = 8
/**
 * A token of at least 8 characters, or one that holds a marker: the rules
 * before this one mask a key, an email, an address or a card inside a token
 * and leave the rest of it.
 */
const HTTP_CREDENTIAL_REGEX = new RegExp(
  String.raw`\b(?<scheme>[Bb]earer|[Bb]asic)\s+(?<token>(?:${HTTP_TOKEN_CHAR_SOURCE}*(?:${REDACTED_SOURCE}${HTTP_TOKEN_CHAR_SOURCE}*)+|${HTTP_TOKEN_CHAR_SOURCE}{${HTTP_TOKEN_MIN_LENGTH},})=*)`,
  'gu'
)
const HTTP_SCHEMES = ['Bearer', 'bearer', 'Basic', 'basic'] as const
const WHITESPACE_REGEX = /\s/u
const CREDENTIAL_MARK_REGEX = /[\d\-.~+/]/u
/**
 * Provider keys with a documented prefix, each with what every match contains.
 * A key starts only after a character outside the key alphabet, for the
 * reason given on `JWT_REGEX`.
 */
const PROVIDER_KEY_RULES: readonly (readonly [readonly string[], RegExp])[] = [
  [
    ['gh', 'github_pat_'],
    /(?<![\w-])(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_\w{22,})/gu
  ],
  [['npm_'], /(?<![\w-])npm_[A-Za-z0-9]{36,}/gu],
  [['sk-'], /(?<![\w-])sk-(?:ant|proj)-[\w-]{20,}/gu],
  [['k_live_'], /(?<![\w-])[rs]k_live_[A-Za-z0-9]{16,}/gu],
  [['xox', 'xapp-'], /(?<![\w-])(?:xox[abp]-|xapp-\d-)[A-Za-z0-9-]{10,}/gu],
  [['IA'], /(?<![\w-])A[KS]IA[A-Z0-9]{16}\b/gu]
]
const PEM_BEGIN = '-----BEGIN '
const PEM_END = '-----END '
const PEM_DASHES = '-----'
const PEM_PRIVATE_KEY_LINE_END = 'PRIVATE KEY-----'
/** No `i` flag, under which `[A-Z]` would match every lowercase letter too. */
const INNER_CAPITAL_REGEX = /\w[A-Z]/u
const looksLikeCredential = (token: string): boolean =>
  token.includes(REDACTED_TEXT) ||
  CREDENTIAL_MARK_REGEX.test(token) ||
  INNER_CAPITAL_REGEX.test(token)

/**
 * The scheme a token ends with when whitespace follows it, as in
 * `Bearer [REDACTED]/Basic dXNlcjpwYXNz`, or ''.
 */
const trailingScheme = (token: string, next: string): string => {
  if (!WHITESPACE_REGEX.test(next)) {
    return ''
  }
  for (const scheme of HTTP_SCHEMES) {
    const before = token.charAt(token.length - scheme.length - 1)
    if (token.endsWith(scheme) && !WORD_CHAR_REGEX.test(before)) {
      return scheme
    }
  }
  return ''
}

/**
 * An `exec` loop, not `replaceAll`: a token that ends with a scheme followed
 * by whitespace stops before that scheme, and the search resumes there, so a
 * second credential is masked too.
 */
const redactHttpCredentials = (text: string): string => {
  let result = ''
  let copiedTo = 0
  HTTP_CREDENTIAL_REGEX.lastIndex = 0
  let match = HTTP_CREDENTIAL_REGEX.exec(text)
  while (match !== null) {
    const [whole, scheme = '', matchedToken = ''] = match
    const inner = trailingScheme(
      matchedToken,
      text.charAt(match.index + whole.length)
    )
    const token = matchedToken.slice(0, matchedToken.length - inner.length)
    const end = match.index + whole.length - inner.length
    HTTP_CREDENTIAL_REGEX.lastIndex = end
    // The length is the matched token's: one that is short only because a
    // scheme was cut off its end is still a credential.
    if (
      matchedToken.length >= HTTP_TOKEN_MIN_LENGTH &&
      looksLikeCredential(token)
    ) {
      result += `${text.slice(copiedTo, match.index)}${scheme} ${REDACTED_TEXT}`
      copiedTo = end
    }
    match = HTTP_CREDENTIAL_REGEX.exec(text)
  }
  return copiedTo === 0 ? text : `${result}${text.slice(copiedTo)}`
}

const PAN_MIN_LEN = 13
const PAN_MAX_LEN = 19

export interface RedactRules {
  keys?: readonly string[]
  patterns?: readonly RegExp[]
}

export const DEFAULT_REDACT_KEYS: readonly string[] = [
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'cookies',
  'x-api-key',
  'api-key',
  'apikey',
  'x-auth-token',
  'password',
  'passwd',
  'secret',
  'client-secret',
  'signature',
  'sig',
  'token',
  'access-token',
  'refresh-token',
  'id-token',
  'session',
  'session-id',
  'sessionid',
  'jsessionid',
  'phpsessid',
  'private-key',
  'credit-card',
  'card-number',
  'cvv',
  'cvv2',
  'cvc',
  'ssn',
  'passphrase',
  'ocp-apim-subscription-key'
]

const CAMEL_CASE_BOUNDARY_REGEX = /(?<before>[a-z0-9])(?<after>[A-Z])/gu
// The last capital of a run starts the next word: `DBPassword` is `db-password`.
const ACRONYM_BOUNDARY_REGEX = /(?<before>[A-Z])(?<after>[A-Z][a-z])/gu

const normalizeKeyName = (key: string): string =>
  key
    .replaceAll(CAMEL_CASE_BOUNDARY_REGEX, '$<before>-$<after>')
    .replaceAll(ACRONYM_BOUNDARY_REGEX, '$<before>-$<after>')
    .replaceAll('_', '-')
    .toLowerCase()

/**
 * A capital run inside a word, as in `PASSWord`, reads as one word only
 * without the acronym split, so a name is also checked this way and no name
 * matched before the split is let through.
 */
const normalizeKeyNameWithoutAcronyms = (key: string): string =>
  key
    .replaceAll(CAMEL_CASE_BOUNDARY_REGEX, '$<before>-$<after>')
    .replaceAll('_', '-')
    .toLowerCase()

const SENSITIVE_KEY_PARTS: ReadonlySet<string> = new Set([
  'authorization',
  'jwt',
  'passphrase',
  'passwd',
  'password',
  'secret'
])
const SENSITIVE_LAST_KEY_PARTS: ReadonlySet<string> = new Set([
  'signature',
  'token'
])
const KEY_PART = 'key'
const SENSITIVE_KEY_QUALIFIERS: ReadonlySet<string> = new Set([
  'access',
  'api',
  'auth',
  'encryption',
  'functions',
  'master',
  'private',
  'signing'
])

const SENSITIVE_TOKEN_QUALIFIERS: readonly string[] = [
  'access',
  'api',
  'auth',
  'bearer',
  'csrf',
  'id',
  'refresh',
  'session',
  'xsrf'
]
/**
 * A name's last word when it is two words written as one, such as
 * `pgpassword`, `accesstoken` or `privatekey`. `invalidtoken` and
 * `showpassword` match too, as `invalid-token` and `show-password` do. A bare
 * `key` ends `monkey` and `idempotencykey`, so each qualifier is listed. A
 * phrase with a space in it is not a word.
 */
const JOINED_SENSITIVE_WORD_REGEX = new RegExp(
  String.raw`^[a-z\d]*(?:password|passwd|secret|(?:${SENSITIVE_TOKEN_QUALIFIERS.join('|')})token|(?:secret|${[...SENSITIVE_KEY_QUALIFIERS].join('|')})key)$`,
  'u'
)
/** Starts only at the first digit, or a long number would be read again from each. */
const TRAILING_DIGITS_REGEX = /(?<!\d)\d+$/u

const isSensitiveName = (key: string): boolean => {
  // `password2` and `API_KEY_2` name the same kind of value as without a number.
  const parts = normalizeKeyName(key)
    .split('-')
    .map(part => part.replace(TRAILING_DIGITS_REGEX, ''))
    .filter(part => part !== '')
  const lastPart = parts.at(-1) ?? ''
  const endsInQualifiedKey =
    lastPart === KEY_PART && SENSITIVE_KEY_QUALIFIERS.has(parts.at(-2) ?? '')
  return (
    DEFAULT_REDACT_KEYS.includes(parts.join('-')) ||
    parts.some(part => SENSITIVE_KEY_PARTS.has(part)) ||
    SENSITIVE_LAST_KEY_PARTS.has(lastPart) ||
    endsInQualifiedKey ||
    JOINED_SENSITIVE_WORD_REGEX.test(lastPart)
  )
}

const KEY_SEGMENT_SEPARATOR_REGEX = /[.:[\]]/u
const INDEX_SEGMENT_REGEX = /^\d+$/u

/**
 * Flattened attributes join with `.` and form or query names with `[ ]`, so
 * only the last segment names the value: `k8s.secret.name` is a name, while
 * `user.password` and `token[0]` hold a secret.
 */
const leafOfKey = (key: string): string => {
  const leaf = key
    .split(KEY_SEGMENT_SEPARATOR_REGEX)
    .findLast(segment => segment !== '' && !INDEX_SEGMENT_REGEX.test(segment))
  return leaf ?? key
}

// The whole name is still checked, so no key masked before is let through.
const isSensitiveByDefault = (key: string): boolean => {
  const leaf = leafOfKey(key)
  return isSensitiveName(key) || (leaf !== key && isSensitiveName(leaf))
}

const ID_KEYS: ReadonlySet<string> = new Set([
  'parent-span-id',
  'span-id',
  'trace-id',
  // Each B3 header twice: `x-b3-traceid`, and `X-B3-TraceId` split into words.
  'x-b3-parent-span-id',
  'x-b3-parentspanid',
  'x-b3-span-id',
  'x-b3-spanid',
  'x-b3-trace-id',
  'x-b3-traceid',
  'x-datadog-parent-id',
  'x-datadog-trace-id'
])
/**
 * Dotted attributes, behind any prefix: `id` alone does not name a trace, and
 * `parent.id` is also the parent of a comment or an order.
 */
const DOTTED_ID_KEY_REGEX =
  /(?:^|[.:[\]])(?:span|trace|(?:span|trace|transaction)\.parent)\.id$/u

/** Whether `key` names a trace or span id, alone or as the last part of a joined key. */
const isTraceIdName = (key: string, normalized: string): boolean =>
  ID_KEYS.has(normalized) ||
  (KEY_SEGMENT_SEPARATOR_REGEX.test(key) &&
    (ID_KEYS.has(normalizeKeyName(leafOfKey(key))) ||
      DOTTED_ID_KEY_REGEX.test(normalized)))

/**
 * A program logs the same few field names on every record, so the answer for
 * a name is kept. Query and header names come from the client, so a long name
 * is not kept and the map is emptied when it fills.
 */
const SENSITIVE_BY_DEFAULT_MAX = 1024
const SENSITIVE_BY_DEFAULT_KEY_LENGTH = 64

interface KeyName {
  namesTraceId: boolean
  normalized: string
  normalizedWithoutAcronyms: string
  sensitiveByDefault: boolean
}

const keyNameCache = new Map<string, KeyName>()

const readKeyName = (key: string): KeyName => {
  let name = keyNameCache.get(key)
  if (name === undefined) {
    const normalized = normalizeKeyName(key)
    const normalizedWithoutAcronyms = normalizeKeyNameWithoutAcronyms(key)
    name = {
      namesTraceId:
        isTraceIdName(key, normalized) ||
        isTraceIdName(normalizedWithoutAcronyms, normalizedWithoutAcronyms),
      normalized,
      normalizedWithoutAcronyms,
      // A normalized name normalizes to itself, so this checks the old form.
      sensitiveByDefault:
        isSensitiveByDefault(key) ||
        isSensitiveByDefault(normalizedWithoutAcronyms)
    }
    if (key.length <= SENSITIVE_BY_DEFAULT_KEY_LENGTH) {
      if (keyNameCache.size >= SENSITIVE_BY_DEFAULT_MAX) {
        keyNameCache.clear()
      }
      keyNameCache.set(key, name)
    }
  }
  return name
}

interface NormalizedExtraKeys {
  names: Set<string>
  namesWithoutAcronyms: Set<string>
  source: readonly string[]
}

/**
 * `redactKeys` is checked against every record key, query name and header, so
 * each array is normalised once. The caller owns the array and may edit it, so
 * a cached entry is reused only while the array still holds the same names.
 */
const normalizedExtraKeys = new WeakMap<
  readonly string[],
  NormalizedExtraKeys
>()

const sameNames = (
  current: readonly string[],
  cached: readonly string[]
): boolean =>
  current.length === cached.length &&
  current.every((name, index) => name === cached[index])

const normalizeExtraKeys = (
  extraKeys: readonly string[]
): NormalizedExtraKeys => {
  const cached = normalizedExtraKeys.get(extraKeys)
  if (cached !== undefined && sameNames(extraKeys, cached.source)) {
    return cached
  }
  const normalized = {
    names: new Set(extraKeys.map(normalizeKeyName)),
    namesWithoutAcronyms: new Set(
      extraKeys.map(normalizeKeyNameWithoutAcronyms)
    ),
    source: [...extraKeys]
  }
  normalizedExtraKeys.set(extraKeys, normalized)
  return normalized
}

/** True when `key` is one of the caller's `redactKeys`, built in or not. */
const isListedKey = (key: string, extraKeys?: readonly string[]): boolean => {
  if (extraKeys === undefined || extraKeys.length === 0) {
    return false
  }
  const listed = normalizeExtraKeys(extraKeys)
  const name = readKeyName(key)
  return (
    listed.names.has(name.normalized) ||
    listed.namesWithoutAcronyms.has(name.normalizedWithoutAcronyms)
  )
}

export const isSensitiveKey = (
  key: string,
  extraKeys?: readonly string[]
): boolean => readKeyName(key).sensitiveByDefault || isListedKey(key, extraKeys)

const PINO_PLAIN_PATH_REGEX = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/u
// pino's path parser has no escapes: a bracket ends at the first `]` whatever
// the quotes, and any `,` or `..` in a path is rejected.
const PINO_UNQUOTABLE_REGEX = /[[\],]|\.\./u

const pinoPathsForKey = (key: string): string[] => {
  if (PINO_PLAIN_PATH_REGEX.test(key)) {
    return [key, `*.${key}`]
  }
  const quote = key.includes('"') ? "'" : '"'
  if (PINO_UNQUOTABLE_REGEX.test(key) || key.includes(quote)) {
    return []
  }
  const segment = `[${quote}${key}${quote}]`
  return [segment, `*${segment}`]
}

/**
 * pino redact paths for every default and extra key: top-level and one nesting
 * level. A key pino cannot express gets no path; the key masking still covers it.
 */
export const buildPinoRedactPaths = (extraKeys?: readonly string[]): string[] =>
  [...DEFAULT_REDACT_KEYS, ...(extraKeys ?? [])].flatMap(pinoPathsForKey)

const ZERO_CODE_POINT = 48

/** Luhn check over `digits[from, to)`, which holds decimal digits only. */
const passesLuhn = (digits: string, from: number, to: number): boolean => {
  let sum = 0
  let alternate = false

  for (let i = to - 1; i >= from; i -= 1) {
    let n = (digits.codePointAt(i) ?? ZERO_CODE_POINT) - ZERO_CODE_POINT
    if (alternate) {
      n *= 2
      if (n > 9) {
        n -= 9
      }
    }
    sum += n
    alternate = !alternate
  }

  return sum % 10 === 0
}

interface CardNetwork {
  lengths: readonly number[]
  name: string
  /** `[first, last]`, both with the same number of digits. */
  prefixes: readonly (readonly [string, string])[]
}

/**
 * About one digit string in ten passes the Luhn check, so a number counts as a
 * card only with a network's prefix and length. Snowflake ids and millisecond
 * timestamps start with `1`, which no network here uses.
 */
const CARD_NETWORKS: readonly CardNetwork[] = [
  {
    name: 'Visa',
    lengths: [13, 16, 19],
    prefixes: [['4', '4']]
  },
  {
    name: 'Mastercard',
    lengths: [16],
    prefixes: [
      ['51', '55'],
      ['2221', '2720']
    ]
  },
  {
    name: 'American Express',
    lengths: [15],
    prefixes: [
      ['34', '34'],
      ['37', '37']
    ]
  },
  {
    name: 'Discover',
    lengths: [16, 17, 18, 19],
    prefixes: [
      ['6011', '6011'],
      ['644', '649'],
      ['65', '65']
    ]
  },
  {
    name: 'UnionPay',
    lengths: [16, 17, 18, 19],
    prefixes: [['62', '62']]
  },
  {
    name: 'JCB',
    lengths: [16, 17, 18, 19],
    prefixes: [['3528', '3589']]
  },
  {
    name: 'Diners Club',
    lengths: [14, 15, 16, 17, 18, 19],
    prefixes: [
      ['300', '305'],
      ['36', '36'],
      ['38', '39']
    ]
  },
  {
    // Verve, and Elo outside Visa's and Discover's ranges, fall under these.
    name: 'Maestro',
    lengths: [13, 14, 15, 16, 17, 18, 19],
    prefixes: [
      ['50', '50'],
      ['56', '59'],
      ['63', '63'],
      ['67', '67']
    ]
  },
  {
    name: 'Mir',
    lengths: [16, 17, 18, 19],
    prefixes: [['2200', '2204']]
  },
  {
    name: 'RuPay',
    lengths: [16],
    prefixes: [
      ['60', '60'],
      ['81', '82']
    ]
  },
  {
    name: 'Troy',
    lengths: [16],
    prefixes: [['9792', '9792']]
  }
]

/** Both ends of every prefix range start with the same digit. */
const CARD_FIRST_DIGITS: ReadonlySet<string> = new Set(
  CARD_NETWORKS.flatMap(network =>
    network.prefixes.map(([first]) => first.charAt(0))
  )
)

/** The networks whose cards can start with the digits at `from`. */
const cardNetworksAt = (digits: string, from: number): CardNetwork[] =>
  CARD_FIRST_DIGITS.has(digits.charAt(from))
    ? CARD_NETWORKS.filter(network =>
        network.prefixes.some(([first, last]) => {
          const prefix = digits.slice(from, from + first.length)
          return prefix >= first && prefix <= last
        })
      )
    : []

interface DigitRun {
  /** Every digit of the run, separators dropped. */
  digits: string
  /** Per group: how many digits the run holds up to the end of that group. */
  digitsThrough: number[]
  groups: RegExpExecArray[]
}

/**
 * Index of the group that ends the longest card starting at group `first`, or
 * -1. Longest first, so a shorter prefix that happens to pass the check does
 * not leave the card's last digits in the log.
 */
const lastGroupOfCard = (run: DigitRun, first: number): number => {
  const from = first === 0 ? 0 : (run.digitsThrough[first - 1] ?? 0)
  let last = first
  while ((run.digitsThrough[last + 1] ?? Infinity) - from <= PAN_MAX_LEN) {
    last += 1
  }
  if ((run.digitsThrough[last] ?? 0) - from < PAN_MIN_LEN) {
    return -1
  }
  const networks = cardNetworksAt(run.digits, from)
  if (networks.length === 0) {
    return -1
  }
  for (; last >= first; last -= 1) {
    const to = run.digitsThrough[last] ?? 0
    const length = to - from
    if (length < PAN_MIN_LEN) {
      return -1
    }
    if (
      length <= PAN_MAX_LEN &&
      networks.some(network => network.lengths.includes(length)) &&
      passesLuhn(run.digits, from, to)
    ) {
      return last
    }
  }
  return -1
}

/**
 * A card is a window of whole digit groups inside the run, so `id 12` in front
 * of a card or a CVV after it does not hide the card. Every group is tried as
 * a start and overlapping windows are redacted as one, so a window that passes
 * the check by chance and ends inside a card does not leave the card's tail.
 */
const redactCardsInRun = (
  text: string,
  offset: number,
  whole: string
): string => {
  if (text.length < PAN_MIN_LEN) {
    return text
  }

  const run: DigitRun = { digits: '', digitsThrough: [], groups: [] }
  for (const group of text.matchAll(DIGIT_GROUP_REGEX)) {
    run.digits += group[0]
    run.digitsThrough.push(run.digits.length)
    run.groups.push(group)
  }
  // A group that runs into a word, as in `12ab`, is not a number of its own.
  const endsInDigit = !text.endsWith(' ') && !text.endsWith('-')
  if (endsInDigit && WORD_CHAR_REGEX.test(whole.charAt(offset + text.length))) {
    run.groups.pop()
    run.digitsThrough.pop()
  }

  let result = ''
  let copiedTo = 0
  let spanFirst = -1
  let spanLast = -1
  const closeSpan = (): void => {
    const firstGroup = run.groups[spanFirst]
    const lastGroup = run.groups[spanLast]
    if (firstGroup !== undefined && lastGroup !== undefined) {
      result += `${text.slice(copiedTo, firstGroup.index)}${REDACTED_TEXT}`
      copiedTo = lastGroup.index + lastGroup[0].length
    }
  }

  for (let first = 0; first < run.groups.length; first += 1) {
    const last = lastGroupOfCard(run, first)
    if (last !== -1 && first > spanLast) {
      closeSpan()
      spanFirst = first
    }
    spanLast = Math.max(spanLast, last)
  }
  closeSpan()

  return copiedTo === 0 ? text : `${result}${text.slice(copiedTo)}`
}

const redactCardsIn = (text: string): string =>
  text.replaceAll(DIGIT_RUN_REGEX, redactCardsInRun)

/**
 * A UUID's digit groups, joined across its hyphens, can have a card's prefix,
 * length and check digit, so the card scan skips every UUID.
 */
const redactCreditCardCandidates = (text: string): string => {
  if (!text.includes('-')) {
    return redactCardsIn(text)
  }
  let result = ''
  let copiedTo = 0
  for (const uuid of text.matchAll(UUID_REGEX)) {
    result += `${redactCardsIn(text.slice(copiedTo, uuid.index))}${uuid[0]}`
    copiedTo = uuid.index + uuid[0].length
  }
  return `${result}${redactCardsIn(text.slice(copiedTo))}`
}

/**
 * Each country's IBAN length, from the SWIFT IBAN Registry (release 101). A
 * country left out of the registry has no IBAN.
 */
const IBAN_LENGTHS: Readonly<Record<string, number>> = {
  AD: 24,
  AE: 23,
  AL: 28,
  AT: 20,
  AZ: 28,
  BA: 20,
  BE: 16,
  BG: 22,
  BH: 22,
  BI: 27,
  BR: 29,
  BY: 28,
  CH: 21,
  CR: 22,
  CY: 28,
  CZ: 24,
  DE: 22,
  DJ: 27,
  DK: 18,
  DO: 28,
  EE: 20,
  EG: 29,
  ES: 24,
  FI: 18,
  FK: 18,
  FO: 18,
  FR: 27,
  GB: 22,
  GE: 22,
  GI: 23,
  GL: 18,
  GR: 27,
  GT: 28,
  HN: 28,
  HR: 21,
  HU: 28,
  IE: 22,
  IL: 23,
  IQ: 23,
  IS: 26,
  IT: 27,
  JO: 30,
  KW: 30,
  KZ: 20,
  LB: 28,
  LC: 32,
  LI: 21,
  LT: 20,
  LU: 20,
  LV: 21,
  LY: 25,
  MC: 27,
  MD: 24,
  ME: 22,
  MK: 19,
  MN: 20,
  MR: 27,
  MT: 31,
  MU: 30,
  NI: 28,
  NL: 18,
  NO: 15,
  OM: 23,
  PK: 24,
  PL: 28,
  PS: 29,
  PT: 25,
  QA: 29,
  RO: 24,
  RS: 22,
  RU: 33,
  SA: 24,
  SC: 31,
  SD: 18,
  SE: 24,
  SI: 19,
  SK: 24,
  SM: 27,
  SO: 23,
  ST: 25,
  SV: 28,
  TL: 23,
  TN: 24,
  TR: 26,
  UA: 29,
  VA: 22,
  VG: 24,
  XK: 20,
  YE: 30
}

/**
 * Two capitals and two check digits at a word start, then capitals and
 * digits, compact or in groups of four split by single spaces, as an IBAN is
 * printed. The country's length ends the IBAN, not the end of this match,
 * which may take in a word written after it (`DE89 … 00 EUR`).
 */
const IBAN_CANDIDATE_REGEX =
  /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?/gu
const IBAN_CHECK_MIN = 2
const IBAN_CHECK_MAX = 98

/**
 * ISO 7064 MOD 97-10 over `iban` with its first four characters moved to the
 * end, a letter read as 10 to 35. A valid IBAN leaves 1.
 */
const ibanRemainder = (iban: string): number => {
  let remainder = 0
  for (const char of `${iban.slice(4)}${iban.slice(0, 4)}`) {
    const value = Number.parseInt(char, 36)
    remainder = (remainder * (value < 10 ? 10 : 100) + value) % 97
  }
  return remainder
}

/** Where the IBAN that starts `candidate`, found at `start`, ends, or -1. */
const ibanEnd = (text: string, start: number, candidate: string): number => {
  const length = IBAN_LENGTHS[candidate.slice(0, 2)]
  if (length === undefined) {
    return -1
  }
  let iban = ''
  let end = 0
  while (iban.length < length && end < candidate.length) {
    const char = candidate.charAt(end)
    if (char !== ' ') {
      iban += char
    }
    end += 1
  }
  const check = Number(iban.slice(2, 4))
  return iban.length === length &&
    !WORD_CHAR_REGEX.test(text.charAt(start + end)) &&
    check >= IBAN_CHECK_MIN &&
    check <= IBAN_CHECK_MAX &&
    ibanRemainder(iban) === 1
    ? start + end
    : -1
}

const redactIbans = (text: string): string => {
  let result = ''
  let copiedTo = 0
  IBAN_CANDIDATE_REGEX.lastIndex = 0
  let match = IBAN_CANDIDATE_REGEX.exec(text)
  while (match !== null) {
    const end = ibanEnd(text, match.index, match[0])
    if (end === -1) {
      // An IBAN can start at a later group of a candidate that is not one.
      IBAN_CANDIDATE_REGEX.lastIndex = match.index + 1
    } else {
      result += `${text.slice(copiedTo, match.index)}${REDACTED_TEXT}`
      copiedTo = end
      IBAN_CANDIDATE_REGEX.lastIndex = end
    }
    match = IBAN_CANDIDATE_REGEX.exec(text)
  }
  return copiedTo === 0 ? text : `${result}${text.slice(copiedTo)}`
}

const endsWithUrlScheme = (text: string, end: number): boolean => {
  for (let i = end - 1; i >= 0; i -= 1) {
    const char = text.charAt(i)
    if (URL_SCHEME_LETTER_REGEX.test(char)) {
      return true
    }
    if (!URL_SCHEME_MARK_REGEX.test(char)) {
      return false
    }
  }
  return false
}

/**
 * Text with none of these cannot hold what a rule below matches: each needs a
 * `:`, `@`, `.` or whitespace (a private key header has a space), or, for a
 * card, a digit run (see `DIGIT_RUN_REGEX`) with 13 digits, or, for an IBAN,
 * two capitals and two digits at a word start. Request ids, methods and path
 * segments rarely have any.
 */
const MAY_HOLD_SECRET_REGEX = /[:@.\s]|\b(?:\d[ -]*){13}|\b[A-Z]{2}\d\d/u
/** The test is linear but not free, so only short text takes it. */
const MAY_HOLD_SECRET_MAX_LENGTH = 256

const mayHoldSecret = (text: string): boolean =>
  text.length > MAY_HOLD_SECRET_MAX_LENGTH || MAY_HOLD_SECRET_REGEX.test(text)

/**
 * A provider key needs none of the above, only its prefix at a word start, so
 * text with none of them is tested for one. Every key has at least 15
 * characters (`xoxb-` and 10) and holds a `_`, `I`, `k` or `x`; the test for
 * those costs about half as much as the prefix test on a typical id.
 */
const KEY_MIN_LENGTH = 15
const KEY_MARK_REGEX = /[_Ikx]/u
const KEY_PREFIX_REGEX =
  /\b(?:g(?:h[pousr]|ithub_pat)_|npm_|[rs]k_live_|sk-(?:ant|proj)-|x(?:ox[abp]|app-\d)-|A[KS]IA)/u

const mayHoldKey = (text: string): boolean =>
  text.length >= KEY_MIN_LENGTH &&
  KEY_MARK_REGEX.test(text) &&
  KEY_PREFIX_REGEX.test(text)

const holdsLineBreak = (text: string): boolean =>
  text.includes('\n') || text.includes('\r')

/** Where a key starts and where it ends, past its last character. */
type Span = readonly [start: number, end: number]

/**
 * Where a private key block whose header ends at `headerEnd` ends: after the
 * first end line that closes on its line and ends in `PRIVATE KEY-----`. An
 * end line that closes with another label, such as `-----` inside a key, is
 * passed over. An end line that does not close on its line, or none at all,
 * runs the block to the end of the text. Each end marker is looked at once.
 */
const privateKeyBlockEnd = (text: string, headerEnd: number): number => {
  let end = text.indexOf(PEM_END, headerEnd)
  while (end !== -1) {
    const endClose = text.indexOf(PEM_DASHES, end + PEM_END.length)
    if (endClose === -1) {
      break
    }
    const lineEnd = endClose + PEM_DASHES.length
    const line = text.slice(end, lineEnd)
    if (holdsLineBreak(line)) {
      break
    }
    if (line.endsWith(PEM_PRIVATE_KEY_LINE_END)) {
      return lineEnd
    }
    end = text.indexOf(PEM_END, endClose)
  }
  return text.length
}

/**
 * A loop over `indexOf`, not a lazy pattern between the two markers: such a
 * pattern rescans to the end of the text from every begin line that has no
 * end line, which is quadratic. A header is one line, so `-----` on a later
 * line does not close it, and a header that does not close is not one.
 */
const privateKeyBlockSpans = (text: string): Span[] => {
  const spans: Span[] = []
  let begin = text.indexOf(PEM_BEGIN)
  while (begin !== -1) {
    const headerClose = text.indexOf(PEM_DASHES, begin + PEM_BEGIN.length)
    if (headerClose === -1) {
      break
    }
    const headerEnd = headerClose + PEM_DASHES.length
    const header = text.slice(begin, headerEnd)
    if (!header.endsWith(PEM_PRIVATE_KEY_LINE_END) || holdsLineBreak(header)) {
      begin = text.indexOf(PEM_BEGIN, headerClose)
      continue
    }
    const blockEnd = privateKeyBlockEnd(text, headerEnd)
    spans.push([begin, blockEnd])
    begin = text.indexOf(PEM_BEGIN, blockEnd)
  }
  return spans
}

const holdsAny = (text: string, marks: readonly string[]): boolean =>
  marks.some(mark => text.includes(mark))

/** Adds a span for each non-empty match of a global `pattern` in `text`. */
const addMatchSpans = (text: string, pattern: RegExp, spans: Span[]): void => {
  for (const match of text.matchAll(pattern)) {
    if (match[0].length > 0) {
      spans.push([match.index, match.index + match[0].length])
    }
  }
}

/**
 * Adds a span of `text` for each non-empty match of a global `pattern` in
 * `masked`, which is `text` with each of `runs` (sorted, none overlapping)
 * written as one marker. A match that takes in part of a marker takes in the
 * whole run.
 */
const addMaskedMatchSpans = (
  masked: string,
  runs: readonly Span[],
  pattern: RegExp,
  spans: Span[]
): void => {
  const markers: number[] = []
  let shift = 0
  for (const [start, end] of runs) {
    markers.push(start - shift)
    shift += end - start - REDACTED_TEXT.length
  }
  // The span of `text` that `masked[at]` stands for.
  const textSpan = (at: number): Span => {
    let low = 0
    let high = markers.length
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      if ((markers[middle] as number) <= at) {
        low = middle + 1
      } else {
        high = middle
      }
    }
    if (low === 0) {
      return [at, at + 1]
    }
    const run = runs[low - 1] as Span
    const markerEnd = (markers[low - 1] as number) + REDACTED_TEXT.length
    if (at < markerEnd) {
      return run
    }
    const start = run[1] + at - markerEnd
    return [start, start + 1]
  }
  for (const match of masked.matchAll(pattern)) {
    if (match[0].length > 0) {
      const [start] = textSpan(match.index)
      const [, end] = textSpan(match.index + match[0].length - 1)
      spans.push([start, end])
    }
  }
}

const bySpanStart = (spans: readonly Span[]): Span[] =>
  spans.toSorted((x, y) => x[0] - y[0])

/**
 * The runs of overlapping spans, which are sorted by start. Spans that only
 * touch stay apart, as two keys masked one after the other do.
 */
const mergeSpans = (spans: readonly Span[]): Span[] => {
  const runs: Span[] = []
  for (const span of spans) {
    const last = runs.at(-1)
    if (last === undefined || span[0] >= last[1]) {
      runs.push(span)
    } else if (span[1] > last[1]) {
      runs[runs.length - 1] = [last[0], span[1]]
    }
  }
  return runs
}

/**
 * Writes one `[REDACTED]` for each of `runs`, which are sorted by start and do
 * not overlap.
 */
const maskSpans = (text: string, runs: readonly Span[]): string => {
  if (runs.length === 0) {
    return text
  }
  let result = ''
  let copiedTo = 0
  for (const [start, end] of runs) {
    result += `${text.slice(copiedTo, start)}${REDACTED_TEXT}`
    copiedTo = end
  }
  return `${result}${text.slice(copiedTo)}`
}

/**
 * The private key blocks and provider keys in `text`, and `text` with each of
 * them written as one marker. The provider rules run on the text with its
 * blocks masked, where they would find a key once the blocks are masked, and
 * their matches are mapped back: no key holds the `[` a marker starts with.
 * No two key spans should overlap: every key character is a word character
 * or `-`, and a key starts only after a character that is neither. They are
 * merged all the same, because overlapping spans would write text twice.
 */
const maskKeys = (text: string): { keys: Span[]; masked: string } => {
  // Every block contains `-----BEGIN `.
  const blocks = text.includes(PEM_BEGIN) ? privateKeyBlockSpans(text) : []
  const masked = maskSpans(text, blocks)
  const providerKeys: Span[] = []
  for (const [marks, pattern] of PROVIDER_KEY_RULES) {
    if (holdsAny(masked, marks)) {
      addMaskedMatchSpans(masked, blocks, pattern, providerKeys)
    }
  }
  if (providerKeys.length === 0) {
    return { keys: blocks, masked }
  }
  const keys = mergeSpans(bySpanStart([...blocks, ...providerKeys]))
  return { keys, masked: maskSpans(text, keys) }
}

/**
 * `text` with its `keys` and every match of `patterns` masked; `masked` is
 * `text` with the keys alone masked. The patterns run in order, as they do on
 * text without a key: each is matched on the text where the keys and the
 * matches of the patterns before it are markers, so a match can start beside
 * a marker. Each is also matched on the text as logged, where a match can
 * take in a key and the text beside it (an access key id and its secret). A
 * pattern never runs on its own markers: one that matches the marker's text
 * would write a marker inside a marker, which the rules after it do not read
 * as one.
 */
const maskKeysAndPatterns = (
  text: string,
  keys: readonly Span[],
  masked: string,
  patterns: readonly RegExp[]
): string => {
  let runs = keys
  let result = masked
  for (const pattern of patterns) {
    const found: Span[] = []
    addMatchSpans(text, pattern, found)
    addMaskedMatchSpans(result, runs, pattern, found)
    if (found.length > 0) {
      runs = mergeSpans(bySpanStart([...runs, ...found]))
      result = maskSpans(text, runs)
    }
  }
  return result
}

const decodeOrRaw = (segment: string): string => {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

const isSensitiveQueryName = (
  name: string,
  keys?: readonly string[]
): boolean => {
  const spaced = name.replaceAll('+', ' ')
  return isSensitiveKey(
    spaced.includes('%') ? decodeOrRaw(spaced) : spaced,
    keys
  )
}

/**
 * `isForm` tells whether the text as logged holds a `&`: masking a URL
 * password can take the only one out of `text`.
 */
const queryValueSpans = (
  text: string,
  isForm: boolean,
  keys?: readonly string[]
): Span[] => {
  const spans: Span[] = []
  let maskedTo = 0
  const maskValueFrom = (valueStart: number, value: RegExp): void => {
    value.lastIndex = valueStart
    value.test(text)
    if (value.lastIndex > valueStart) {
      maskedTo = value.lastIndex
      spans.push([valueStart, maskedTo])
    }
  }
  // Each mark is read once as the matches move forward, so this stays linear.
  let inPath = true
  let nextMark = -1
  const isInPath = (index: number): boolean => {
    while (nextMark < index) {
      if (nextMark >= 0) {
        inPath = text[nextMark] !== '?' && text[nextMark] !== '#'
      }
      TOKEN_MARK_REGEX.lastIndex = nextMark + 1
      nextMark = TOKEN_MARK_REGEX.exec(text)?.index ?? text.length
    }
    return inPath
  }
  const [first] = isForm ? (FORM_FIRST_NAME_REGEX.exec(text) ?? []) : []
  if (first !== undefined && isSensitiveQueryName(first.slice(0, -1), keys)) {
    maskValueFrom(first.length, QUERY_VALUE_REGEX)
  }
  for (const match of text.matchAll(QUERY_NAME_REGEX)) {
    // A match that starts before `maskedTo` lies inside a value already masked.
    if (
      match.index >= maskedTo &&
      isSensitiveQueryName(
        match.groups?.name ?? match.groups?.pathName ?? '',
        keys
      )
    ) {
      maskValueFrom(
        match.index + match[0].length,
        match[0].startsWith(';') && isInPath(match.index)
          ? PATH_PARAMETER_VALUE_REGEX
          : QUERY_VALUE_REGEX
      )
    }
  }
  return spans
}

/** Where the first host end at or after `from` is, or the length. */
const nextHostEnd = (authority: string, from: number): number => {
  URL_HOST_END_REGEX.lastIndex = from
  return URL_HOST_END_REGEX.exec(authority)?.index ?? authority.length
}

/**
 * Where the password in a URL's authority starts and ends, or `undefined`. It
 * is read as `new URL()` reads it, from the first `:` to the last `@`, so a raw
 * `@` in it does not leave its end in the log. A `"`, `<` or `>` can stand in a
 * password too, so it ends the authority only after an `@` or a port. Without
 * that, compact JSON would lose the fields between a URL and a later email. A
 * pair such as `;token=` ends it only after an `@`.
 */
const passwordInAuthority = (authority: string): Span | undefined => {
  const colon = authority.indexOf(':')
  const start = colon + 1
  if (
    colon === -1 ||
    nextHostEnd(authority, authority.indexOf('@')) < colon ||
    URL_JSON_PORT_REGEX.test(authority.slice(start))
  ) {
    return undefined
  }
  const end = nextHostEnd(authority, authority.indexOf('@', start))
  const at = authority.lastIndexOf('@', end)
  return at > start ? [start, at] : undefined
}

/**
 * The password of each URL in `text` (the user part may be empty, as in a
 * Redis URL); a password is a secret whatever it looks like. A loop, not a
 * pattern: finding the last `@` by giving characters back is slow for the
 * reason given on `QUERY_NAME_REGEX`. No two authorities overlap, so this
 * stays linear.
 */
const urlPasswordSpans = (text: string): Span[] => {
  const spans: Span[] = []
  let mark = text.indexOf(URL_AUTHORITY_MARK)
  while (mark !== -1) {
    const start = mark + URL_AUTHORITY_MARK.length
    URL_AUTHORITY_END_REGEX.lastIndex = start
    const end = URL_AUTHORITY_END_REGEX.exec(text)?.index ?? text.length
    const password = passwordInAuthority(text.slice(start, end))
    if (password !== undefined && endsWithUrlScheme(text, mark)) {
      spans.push([start + password[0], start + password[1]])
    }
    // The `:` that ends this authority can start the next URL's `://`.
    mark = text.indexOf(URL_AUTHORITY_MARK, Math.max(start, end - 1))
  }
  return spans
}

/** A group of an address has at most four digits, so its colons are this close. */
const IPV6_COLON_GAP = 5
const IPV6_COLONS = 7

/**
 * Every address holds `::`, or seven colons with one to four digits between
 * them. The address pattern tries every hex letter in the text, which made it
 * the slowest rule on a stack trace, and a stack trace has neither.
 */
const mayHoldIpv6 = (text: string): boolean => {
  let colons = 0
  let last = -1
  for (
    let index = text.indexOf(':');
    index !== -1;
    index = text.indexOf(':', index + 1)
  ) {
    const isNear = colons > 0 && index - last <= IPV6_COLON_GAP
    if (isNear && index - last === 1) {
      return true
    }
    colons = isNear ? colons + 1 : 1
    if (colons === IPV6_COLONS) {
      return true
    }
    last = index
  }
  return false
}

/** Masks what looks like a secret, whatever name stands in front of it. */
const redactByShape = (text: string, patterns?: readonly RegExp[]): string => {
  const textMayHoldSecret = mayHoldSecret(text)
  // Short text holds a key only where `mayHoldKey` says so, and a private key
  // block only with its begin marker, which has a space, so most log messages
  // skip this step.
  const textMayHoldKeys =
    text.length > MAY_HOLD_SECRET_MAX_LENGTH ||
    mayHoldKey(text) ||
    (textMayHoldSecret && text.includes(PEM_BEGIN))
  // Private key blocks and provider keys go first, before the rules below:
  // any of those can match a piece of a key (a digit group, an email's local
  // part) and leave the rest of it in the log.
  const { keys, masked } = textMayHoldKeys
    ? maskKeys(text)
    : { keys: [], masked: text }
  let result = masked

  if (patterns !== undefined) {
    if (keys.length > 0) {
      result = maskKeysAndPatterns(text, keys, masked, patterns)
    } else {
      for (const pattern of patterns) {
        result = result.replaceAll(pattern, REDACTED_TEXT)
      }
    }
  }

  if (result === text ? !textMayHoldSecret : !mayHoldSecret(result)) {
    return result
  }

  // A rule is skipped only when the text lacks what every match contains.
  if (result.includes(URL_AUTHORITY_MARK)) {
    result = maskSpans(result, urlPasswordSpans(result))
  }
  // Every match contains `@`.
  if (result.includes('@')) {
    result = result.replaceAll(EMAIL_REGEX, REDACTED_TEXT)
  }
  // Every match contains a digit, a `.` and a digit.
  if (DIGIT_DOT_DIGIT_REGEX.test(result)) {
    result = result
      .replaceAll(URL_IPV4_REGEX, `${URL_AUTHORITY_MARK}${REDACTED_TEXT}`)
      .replaceAll(IPV4_REGEX, REDACTED_TEXT)
  }
  if (mayHoldIpv6(result)) {
    result = result.replaceAll(IPV6_REGEX, REDACTED_TEXT)
  }
  // Every match starts with two capitals and two digits. Before the card scan:
  // an IBAN's digit groups can make a card number, and masking those alone
  // would leave the rest of the IBAN.
  result = redactIbans(result)
  // Every candidate holds at least PAN_MIN_LEN digits.
  if (result.length >= PAN_MIN_LEN) {
    result = redactCreditCardCandidates(result)
  }
  // Every match contains `eyJ`.
  if (result.includes('eyJ')) {
    result = result.replaceAll(JWT_REGEX, REDACTED_TEXT)
  }
  // Every match contains `earer` or `asic`.
  if (result.includes('earer') || result.includes('asic')) {
    result = redactHttpCredentials(result)
  }
  return result
}

/**
 * Names are read last, so the rules before them still see a value as logged:
 * masking `authorization=Bearer` first would hide the token after it.
 */
export const redactString = (
  text: string,
  patterns?: readonly RegExp[],
  keyNames?: readonly string[]
): string => {
  const result = redactByShape(text, patterns)
  // Only text with an `=` and a character a name can follow holds a pair.
  return result.includes('=') && PAIR_SEPARATOR_REGEX.test(text)
    ? maskSpans(result, queryValueSpans(result, text.includes('&'), keyNames))
    : result
}

const redactText = (text: string, rules?: RedactRules): string =>
  redactString(text, rules?.patterns, rules?.keys)

/** What a name in front of a `=` cannot hold: a path or a URL is not a name. */
const PAIR_NAME_END_REGEX = /[\s=&;#?"'`<>(),{}/\\]/u
const PAIR_NAME_START_REGEX = /[\s"'`(,;&?{]/u
/** The bare value of a name after one of these is left to the query rule. */
const QUERY_NAME_START_REGEX = /[;&?]/u
/**
 * `"name":"` in JSON that error text quotes. In JSON inside a JSON string each
 * quote has backslashes in front, as many before the value as after the name.
 */
const ERROR_JSON_REGEX =
  /"(?=(?<name>[^"\\]+))\k<name>(?<slashes>\\*)"\s*:\s*\k<slashes>"/gu
const OPENING_QUOTE_REGEX = /(?<slashes>\\*)(?<quote>["'])/uy
const BARE_VALUE_REGEX = /[^\s,;&"')}]*/uy
const QUOTE_REGEX = /["']/u
/** What stands after a quote that closes a string, not one that opens a value. */
const CLOSED_QUOTE_REGEX = /[\s,;:&)}\]<>"'\\]|\.(?:\s|$)|$/uy
/** A quote with the backslashes before it, but not an apostrophe in a word. */
const QUOTE_MARK_REGEX = /(?<!\\)\\*(?:"|(?<!\w)'|'(?!\w))|[\n\r]/gu
/** A bare value that holds no secret: a parameter of an SQL query or a literal. */
const PLACEHOLDER_REGEX =
  /^[ \t]*(?:\$\d{1,5}|:[a-z_]\w{0,62}|true|false|null|undefined|none|nil)$/iu
/** The next word when it is not the name of a further pair. */
const PROSE_WORD_REGEX = /[ \t]+(?=(?<word>[^\s=]+))\k<word>(?![ \t]*=)/uy

/**
 * Where a quoted value that starts at `from` ends: at its closing quote, or at
 * the end of the line when the text was cut before one. `slashes` backslashes
 * stand before the opening quote. More before a later quote escape that quote,
 * unless they are escaped backslashes; fewer close a string around the value.
 */
const quotedValueEnd = (
  text: string,
  from: number,
  quote: string,
  slashes: number
): number => {
  let run = 0
  for (let index = from; index < text.length; index += 1) {
    const char = text.charAt(index)
    if (char === '\n' || char === '\r') {
      return index
    }
    if (
      char === quote &&
      (run < slashes || (run - slashes) % (2 * (slashes + 1)) === 0)
    ) {
      return index - Math.min(run, slashes)
    }
    run = char === '\\' ? run + 1 : 0
  }
  return text.length
}

/**
 * Tells whether the quote from `start` to `end`, its backslashes included,
 * closes a string that began earlier on its line, as in `GET "/cb?token="
 * failed`. What follows the quote is checked too, because after a stray quote
 * the count alone would take the opening quote of a value for a closing one.
 * Asked with rising positions only, so each quote is counted once.
 */
const closingQuoteCheck = (
  text: string
): ((start: number, end: number) => boolean) => {
  const open = new Set<string>()
  let countedTo = 0
  return (start, end) => {
    CLOSED_QUOTE_REGEX.lastIndex = end
    if (!CLOSED_QUOTE_REGEX.test(text)) {
      return false
    }
    QUOTE_MARK_REGEX.lastIndex = countedTo
    let mark = QUOTE_MARK_REGEX.exec(text)
    while (mark !== null && mark.index < start) {
      if (mark[0] === '\n' || mark[0] === '\r') {
        open.clear()
      } else if (!open.delete(mark[0])) {
        open.add(mark[0])
      }
      mark = QUOTE_MARK_REGEX.exec(text)
    }
    countedTo = start
    return open.has(text.slice(start, end))
  }
}

/** Finds which of `spans`, sorted, holds a position. Asked with rising ones only. */
const spanFinder = (
  spans: readonly Span[]
): ((position: number) => Span | undefined) => {
  let index = 0
  return position => {
    while ((spans[index]?.[1] ?? Infinity) < position) {
      index += 1
    }
    const span = spans[index]
    return span !== undefined && span[0] <= position ? span : undefined
  }
}

const jsonValueSpans = (text: string, keys?: readonly string[]): Span[] => {
  const spans: Span[] = []
  ERROR_JSON_REGEX.lastIndex = 0
  let match = ERROR_JSON_REGEX.exec(text)
  while (match !== null) {
    const { name = '', slashes = '' } = match.groups ?? {}
    if (isSensitiveKey(name, keys)) {
      const start = ERROR_JSON_REGEX.lastIndex
      const end = quotedValueEnd(text, start, '"', slashes.length)
      if (end > start) {
        spans.push([start, end])
      }
      ERROR_JSON_REGEX.lastIndex = end
    }
    match = ERROR_JSON_REGEX.exec(text)
  }
  return spans
}

const isBlank = (char: string): boolean => char === ' ' || char === '\t'

/**
 * The value of a pair, which starts at `from` or, in `name = value`, after the
 * spaces there.
 */
const pairValueSpan = (
  text: string,
  from: number,
  spaced: boolean,
  closesQuote: (start: number, end: number) => boolean
): Span => {
  let start = from
  if (spaced) {
    while (isBlank(text.charAt(start))) {
      start += 1
    }
  }
  OPENING_QUOTE_REGEX.lastIndex = start
  const { quote, slashes = '' } = OPENING_QUOTE_REGEX.exec(text)?.groups ?? {}
  if (quote !== undefined) {
    const valueStart = OPENING_QUOTE_REGEX.lastIndex
    return closesQuote(start, valueStart)
      ? [start, start]
      : [valueStart, quotedValueEnd(text, valueStart, quote, slashes.length)]
  }
  BARE_VALUE_REGEX.lastIndex = start
  BARE_VALUE_REGEX.test(text)
  let end = BARE_VALUE_REGEX.lastIndex
  // In JSON inside a string, the backslashes belong to the quote after them.
  if (QUOTE_REGEX.test(text.charAt(end))) {
    while (end > start && text.charAt(end - 1) === '\\') {
      end -= 1
    }
  }
  // A parser writes `invalid token = expected ")"`, so a plain word with more
  // prose after it is not a value.
  PROSE_WORD_REGEX.lastIndex = end
  const isProse =
    spaced &&
    !looksLikeCredential(text.slice(start, end)) &&
    PROSE_WORD_REGEX.test(text)
  return [start, isProse ? start : end]
}

/**
 * Whether a bare value right after the `=` belongs to a query, which is masked
 * by its own rule. Asked before the value is read: one can run to the end of
 * the text, and reading it for every pair of a long query is quadratic.
 */
const isQueryValueAt = (
  text: string,
  at: number,
  beforeName: string,
  spaced: boolean
): boolean => {
  if (
    !QUERY_NAME_START_REGEX.test(beforeName) ||
    (spaced && isBlank(text.charAt(at)))
  ) {
    return false
  }
  OPENING_QUOTE_REGEX.lastIndex = at
  return !OPENING_QUOTE_REGEX.test(text)
}

/**
 * The value of each sensitive `name=value` or `name = value` whose name stands
 * after whitespace, a quote, one of `( { , ; & ?` or nothing. Spaces after
 * the `=` belong to a pair only when there are some before it: in
 * `password= port=5432` the password is empty. `==`, `===` and `=>` make no
 * pair. The name is read back from its `=`: a stack trace rarely has one, and
 * no name reaches past the `=` before it, so this stays linear. The `json`
 * values are masked whole, so a pair in one is passed over: its value could
 * end past the JSON value and hide the fields after it.
 */
const pairValueSpans = (
  text: string,
  json: readonly Span[],
  keys?: readonly string[]
): Span[] => {
  const spans: Span[] = []
  const jsonValueAt = spanFinder(json)
  const closesQuote = closingQuoteCheck(text)
  let equals = text.indexOf('=')
  while (equals !== -1) {
    const jsonEnd = jsonValueAt(equals)?.[1]
    if (jsonEnd !== undefined) {
      equals = text.indexOf('=', jsonEnd)
      continue
    }
    let next = equals + 1
    let nameEnd = equals
    while (isBlank(text.charAt(nameEnd - 1))) {
      nameEnd -= 1
    }
    let nameStart = nameEnd
    while (
      nameStart > 0 &&
      !PAIR_NAME_END_REGEX.test(text.charAt(nameStart - 1))
    ) {
      nameStart -= 1
    }
    const name = text.slice(nameStart, nameEnd)
    const before = text.charAt(nameStart - 1)
    const follower = text.charAt(next)
    if (
      name !== '' &&
      follower !== '=' &&
      follower !== '>' &&
      (before === '' || PAIR_NAME_START_REGEX.test(before)) &&
      isSensitiveKey(name, keys)
    ) {
      const spaced = nameEnd < equals
      const [start, end] = isQueryValueAt(text, next, before, spaced)
        ? [next, next]
        : pairValueSpan(text, next, spaced, closesQuote)
      const isPlaceholder =
        PLACEHOLDER_REGEX.test(text.slice(next, end)) &&
        !isListedKey(name, keys)
      if (end > start && !isPlaceholder) {
        spans.push([start, end])
        next = end
      }
    }
    equals = text.indexOf('=', next)
  }
  return spans
}

/**
 * {@link redactText} for the text of an error, which often quotes the body or
 * the DSN that failed. An ordinary string is not read this way: the names are
 * common words, and the scan would run on every string of every record. The
 * three kinds of names are read from the same text, because masking one kind
 * first can remove the `?`, `&` or quote that tells where another's value ends.
 */
const redactErrorText = (text: string, rules?: RedactRules): string => {
  const keys = rules?.keys
  const result = redactByShape(text, rules?.patterns)
  const json = result.includes('"') ? jsonValueSpans(result, keys) : []
  if (!result.includes('=')) {
    return maskSpans(result, json)
  }
  const jsonValueAt = spanFinder(json)
  const query = queryValueSpans(result, text.includes('&'), keys).filter(
    ([start]) => jsonValueAt(start) === undefined
  )
  const pairs = pairValueSpans(result, json, keys)
  return maskSpans(
    result,
    mergeSpans(bySpanStart([...json, ...query, ...pairs]))
  )
}

/** Hex ids, or decimal ids up to 64 bits. */
const ID_REGEX = /^(?:[\da-f]{16}|[\da-f]{32}|\d{1,20})$/iu
const TRACEPARENT_KEYS: ReadonlySet<string> = new Set([
  'trace-parent',
  'traceparent'
])
const TRACEPARENT_REGEX = /^[\da-f]{2}-[\da-f]{32}-[\da-f]{16}-[\da-f]{2}$/iu

/**
 * A span id can be all digits that pass the card check, and a masked id no
 * longer links the line to its trace, so the built-in value patterns skip an
 * id under one of these names. The caller's own patterns still run.
 */
const isTraceId = (key: unknown, value: unknown): value is string => {
  if (typeof value !== 'string' || typeof key !== 'string') {
    return false
  }
  // The value is checked first: it rules out most fields without
  // normalising the key.
  if (TRACEPARENT_REGEX.test(value)) {
    const { normalized, normalizedWithoutAcronyms } = readKeyName(key)
    return (
      TRACEPARENT_KEYS.has(normalized) ||
      TRACEPARENT_KEYS.has(normalizedWithoutAcronyms)
    )
  }
  return ID_REGEX.test(value) && readKeyName(key).namesTraceId
}

const redactCallerPatterns = (text: string, rules?: RedactRules): string => {
  let result = text
  for (const pattern of rules?.patterns ?? []) {
    result = result.replaceAll(pattern, REDACTED_TEXT)
  }
  return result
}

/**
 * The host cannot hold `[REDACTED]`: `[` opens an IPv6 literal. Userinfo would
 * percent-encode it, so one bracket-free token serves both.
 */
const URL_SAFE_REDACT = 'redacted'

const redactUrlAuthoritySegment = (
  value: string,
  rules?: RedactRules
): string => redactText(value, rules).replaceAll(REDACTED_TEXT, URL_SAFE_REDACT)

const redactSearchParams = (
  params: URLSearchParams,
  rules?: RedactRules
): URLSearchParams => {
  const result = new URLSearchParams()
  for (const [key, value] of params) {
    result.append(
      key,
      isSensitiveKey(key, rules?.keys)
        ? URL_SAFE_REDACT
        : redactText(value, rules)
    )
  }
  return result
}

/**
 * Masks the value of each sensitive `;name=value` parameter up to the next
 * literal `;`. Read on the raw segment: decoding first turns an escaped
 * delimiter in the value (`%23`, `%20`, `%26`) into one that ends it early.
 */
const maskPathParameters = (
  segment: string,
  keys?: readonly string[]
): string => {
  const [base, ...parameters] = segment.split(';')
  let changed = false
  const masked = parameters.map(parameter => {
    const equals = parameter.indexOf('=')
    if (
      equals > 0 &&
      equals < parameter.length - 1 &&
      isSensitiveQueryName(parameter.slice(0, equals), keys)
    ) {
      changed = true
      return `${parameter.slice(0, equals + 1)}${REDACTED_TEXT}`
    }
    return parameter
  })
  return changed ? [base, ...masked].join(';') : segment
}

const PATH_END_REGEX = /[?#]/u

/**
 * {@link maskPathParameters} on each segment of the path of a raw relative URL
 * or job path, which ends at its first `?` or `#`.
 */
const maskPathParametersInPath = (
  url: string,
  keys?: readonly string[]
): string => {
  if (!url.includes(';')) {
    return url
  }
  const pathEnd = url.search(PATH_END_REGEX)
  const path = pathEnd === -1 ? url : url.slice(0, pathEnd)
  const masked = path
    .split('/')
    .map(segment =>
      segment.includes(';') ? maskPathParameters(segment, keys) : segment
    )
    .join('/')
  return masked === path ? url : `${masked}${url.slice(path.length)}`
}

const redactPathSegment = (segment: string, rules?: RedactRules): string => {
  const raw = segment.includes(';')
    ? maskPathParameters(segment, rules?.keys)
    : segment
  const decoded = decodeOrRaw(raw)
  const redacted = redactText(decoded, rules)
  if (decoded === raw) {
    return redacted
  }
  return redacted === decoded ? raw : encodeURIComponent(redacted)
}

const redactRequestUrl = (urlString: string, rules?: RedactRules): string => {
  try {
    const u = new URL(urlString)
    if (u.username !== '') {
      u.username = redactUrlAuthoritySegment(u.username, rules)
    }
    if (u.password !== '') {
      u.password = URL_SAFE_REDACT
    }
    const hostname = redactUrlAuthoritySegment(u.hostname, rules)
    // An IPv6 host keeps its brackets here, and the setter silently refuses
    // `[redacted]`, which is no address.
    u.hostname =
      hostname.startsWith('[') && hostname !== u.hostname
        ? URL_SAFE_REDACT
        : hostname
    const pathname = u.pathname
      .split('/')
      .map(segment => redactPathSegment(segment, rules))
      .join('/')
    // The path of a URL such as `mailto:` is opaque and has no working setter.
    const opaque = pathname !== u.pathname && !u.pathname.startsWith('/')
    if (pathname !== u.pathname && !opaque) {
      u.pathname = pathname
    }
    // Assigning `search` re-serializes the query, so do it only when a value
    // changed. The values are decoded here, so patterns never run against
    // percent-encoded text.
    const query = redactSearchParams(u.searchParams, rules).toString()
    if (query !== u.searchParams.toString()) {
      u.search = query
    }
    u.hash = redactText(u.hash, rules)
    return opaque
      ? `${u.protocol}${pathname}${u.search}${u.hash}`
      : u.toString()
  } catch {
    return redactText(urlString, rules).replaceAll(
      REDACTED_TEXT,
      URL_SAFE_REDACT
    )
  }
}

/**
 * A URL the parser gives back as written: a lower-case scheme and host, an
 * optional port, a path of characters it neither escapes nor moves, and a
 * query of characters it leaves alone.
 */
/* oxlint-disable prefer-named-capture-group -- a named group builds a `groups` object per match */
const PLAIN_URL_REGEX =
  /^http(s?):\/\/([a-z0-9._-]+)(?::([1-9]\d{0,4}))?\/([\w.~!$&'()*+,;=:/-]*)(?:\?([\w.~=&-]+))?$/u
/* oxlint-enable prefer-named-capture-group */
/** A last label the parser reads as a number, or a label it decodes. */
const REWRITTEN_HOST_REGEX = /(?:^|\.)\d[^.]*\.?$|xn--/u
const DOT_SEGMENT_REGEX = /(?:^|\/)\.\.?(?:\/|$)/u
const HTTP_PORT = 80
const HTTPS_PORT = 443
const MAX_PORT = 65_535

const isPortKept = (port: string | undefined, secure: boolean): boolean => {
  if (port === undefined) {
    return true
  }
  const value = Number(port)
  return value <= MAX_PORT && value !== (secure ? HTTPS_PORT : HTTP_PORT)
}

/**
 * A query of characters the parser neither escapes nor decodes (no `%` or
 * `+`), so each name and value is read as written. The masking decision is
 * the one `redactSearchParams` makes; any pair it would change sends the URL
 * through the full parse.
 */
const isQueryUnchanged = (query: string, rules?: RedactRules): boolean => {
  for (const pair of query.split('&')) {
    const equals = pair.indexOf('=')
    const name = equals === -1 ? pair : pair.slice(0, equals)
    const value = equals === -1 ? '' : pair.slice(equals + 1)
    if (
      isSensitiveKey(name, rules?.keys) ||
      redactText(value, rules) !== value
    ) {
      return false
    }
  }
  return true
}

/**
 * Most request URLs have no userinfo, fragment, escape or path parameter. Such
 * a URL is a host, plain path segments and perhaps a plain query, so each is
 * checked as text and the URL is parsed only when one of them would change. A
 * server can hand over a request line it did not normalise, so only a URL that
 * parsing leaves as written takes this path.
 */
const redactSerializedUrl = (url: string, rules?: RedactRules): string => {
  const [, secure, host, port, path, query] = PLAIN_URL_REGEX.exec(url) ?? []
  const isPlain =
    host !== undefined &&
    path !== undefined &&
    !path.includes(';') &&
    isPortKept(port, secure === 's') &&
    !REWRITTEN_HOST_REGEX.test(host) &&
    !DOT_SEGMENT_REGEX.test(path)
  if (!isPlain) {
    return redactRequestUrl(url, rules)
  }
  for (const part of [host, ...path.split('/')]) {
    if (redactText(part, rules) !== part) {
      return redactRequestUrl(url, rules)
    }
  }
  if (query !== undefined && !isQueryUnchanged(query, rules)) {
    return redactRequestUrl(url, rules)
  }
  return url
}

const URL_VALUED_HEADERS: ReadonlySet<string> = new Set([
  'content-location',
  'location',
  'referer'
])

const normalizedHref = (value: string): string => {
  try {
    return new URL(value).href
  } catch {
    return value
  }
}

const redactRelativeUrlQuery = (value: string, rules?: RedactRules): string => {
  const hash = value.indexOf('#')
  const queryEnd = hash === -1 ? value.length : hash
  const question = value.indexOf('?')
  if (question === -1 || question >= queryEnd) {
    return redactUrlAuthoritySegment(value, rules)
  }

  const query = value
    .slice(question + 1, queryEnd)
    .split('&')
    .map(pair => {
      const equals = pair.indexOf('=')
      if (equals === -1) {
        return pair
      }
      const key = pair.slice(0, equals)
      return isSensitiveQueryName(key, rules?.keys)
        ? `${key}=${URL_SAFE_REDACT}`
        : pair
    })
    .join('&')
  return redactUrlAuthoritySegment(
    `${value.slice(0, question + 1)}${query}${value.slice(queryEnd)}`,
    rules
  )
}

/**
 * A path that holds a parameter is redacted apart from its query and
 * fragment, so the masked parameter value cannot run on into them.
 */
const redactRelativeUrl = (value: string, rules?: RedactRules): string => {
  const pathEnd = value.search(PATH_END_REGEX)
  const path = pathEnd === -1 ? value : value.slice(0, pathEnd)
  if (!path.includes(';')) {
    return redactRelativeUrlQuery(value, rules)
  }
  const redactedPath = redactUrlAuthoritySegment(
    maskPathParametersInPath(path, rules?.keys),
    rules
  )
  return pathEnd === -1
    ? redactedPath
    : `${redactedPath}${redactRelativeUrlQuery(value.slice(pathEnd), rules)}`
}

const redactHeaderValue = (
  name: string,
  value: string,
  rules?: RedactRules
): string => {
  if (isSensitiveKey(name, rules?.keys)) {
    return REDACTED_TEXT
  }
  if (isTraceId(name, value)) {
    return redactCallerPatterns(value, rules)
  }
  if (!URL_VALUED_HEADERS.has(name.toLowerCase())) {
    return redactText(value, rules)
  }
  if (!URL.canParse(value)) {
    return redactRelativeUrl(value, rules)
  }
  const redacted = redactRequestUrl(value, rules)
  // Keep the client's spelling when nothing was masked: serialising a URL
  // alone adds a trailing slash, and a changed header clones the request.
  return redacted === normalizedHref(value) ? value : redacted
}

const redactHeaders = (headers: Headers, rules?: RedactRules): Headers => {
  const result = new Headers()
  for (const [name, value] of headers) {
    result.append(name, redactHeaderValue(name, value, rules))
  }
  return result
}

const MAX_DEPTH = 64
/** Containers open on the walk. `redact` is synchronous, so one counter serves nested calls too. */
let depth = 0

const withReentrancyGuard = <T>(
  obj: object,
  inProgress: WeakSet<object>,
  run: () => T
): T => {
  inProgress.add(obj)
  depth += 1
  try {
    return run()
  } finally {
    depth -= 1
    inProgress.delete(obj)
  }
}

const UNREADABLE = Symbol('unreadable')

const readToJson = (value: object): unknown => {
  try {
    const { toJSON } = value as { toJSON?: unknown }
    return toJSON
  } catch {
    return UNREADABLE
  }
}

const holdsNoSecret = (value: unknown): boolean =>
  value === null || value === undefined || typeof value === 'boolean'

/**
 * A flag such as `hasPassword: true` keeps its type, so a boolean column in a
 * log backend stays a boolean. A name the caller listed in `redactKeys` is
 * masked whatever it holds: they asked for that field by name.
 */
const masksKeyValue = (
  key: string,
  value: unknown,
  rules?: RedactRules
): boolean =>
  isSensitiveKey(key, rules?.keys) &&
  (!holdsNoSecret(value) || isListedKey(key, rules?.keys))

const isAccessor = (record: object, key: string): boolean => {
  try {
    return Object.getOwnPropertyDescriptor(record, key)?.get !== undefined
  } catch {
    return true
  }
}

/**
 * A record is returned uncopied when nothing in it changes, so a sink reads a
 * getter again: one that gave `null` here could give a secret then.
 */
const masksRecordValue = (
  record: Record<string, unknown>,
  key: string,
  value: unknown,
  rules?: RedactRules
): boolean =>
  masksKeyValue(key, value, rules) ||
  (holdsNoSecret(value) &&
    isSensitiveKey(key, rules?.keys) &&
    isAccessor(record, key))

/**
 * The text in a String box, which the key walk would see as one record per
 * character, so no pattern would match while JSON writes the whole text.
 * Every String box has this own `length`; a class instance has none and an
 * array's is writable, so a tagged object is never probed or its tag read.
 * A Number or Boolean box is walked as a record and JSON writes its value.
 */
const unboxString = (value: object): string | undefined => {
  let length: PropertyDescriptor | undefined
  try {
    length = Object.getOwnPropertyDescriptor(value, 'length')
  } catch {
    return undefined
  }
  if (
    length === undefined ||
    length.writable !== false ||
    length.enumerable ||
    length.configurable
  ) {
    return undefined
  }
  try {
    return String.prototype.valueOf.call(value)
  } catch {
    // A Proxy has no slot, yet its indices still spell out the text.
    return readIndexedText(value, length.value)
  }
}

/** Longer than any log string; a Proxy can claim any length at all. */
const MAX_INDEXED_TEXT = 65_536

/**
 * The text of `length` one-character indices, or `undefined` unless those
 * indices are the object's only own enumerable keys, as on a String box.
 */
const readIndexedText = (
  value: object,
  length: unknown
): string | undefined => {
  // Empty, it holds nothing to mask, and stays a record as before.
  if (
    typeof length !== 'number' ||
    !Number.isSafeInteger(length) ||
    length < 1
  ) {
    return undefined
  }
  // A key walk would be as long, and would write the characters unmasked.
  if (length > MAX_INDEXED_TEXT) {
    return UNSERIALIZABLE_TEXT
  }
  const record = value as Record<number, unknown>
  let text = ''
  try {
    const keys = Object.keys(value)
    if (keys.length !== length) {
      return undefined
    }
    for (let index = 0; index < length; index += 1) {
      const char = record[index]
      if (
        keys[index] !== String(index) ||
        typeof char !== 'string' ||
        char.length !== 1
      ) {
        return undefined
      }
      text += char
    }
  } catch {
    return undefined
  }
  return text
}

/** A Proxy's `ownKeys` trap can throw; the fields read so far are kept. */
const ownNamesOrNone = (value: object): string[] => {
  try {
    return Object.getOwnPropertyNames(value)
  } catch {
    return []
  }
}

/**
 * What a record on the walk is: the data of a log line, its context, or the
 * error on it. `normalizeLoggedError` turns a thrown value into plain records,
 * so only their place on the line tells their text from a context value.
 */
type Place = 'context' | 'error' | 'line'

const CONTEXT_ERROR_KEYS: ReadonlySet<string> = new Set(['err', 'error'])
const ERROR_TEXT_KEYS: ReadonlySet<string> = new Set([
  'cause',
  // What an AggregateError holds.
  'errors',
  'message',
  'stack',
  // A thrown value that is not an error, written out.
  'value'
])

/** Whether a line has an error, thrown or in the context of a log call. */
const carriesError = ({ context, error }: Record<string, unknown>): boolean => {
  const fields = (context ?? {}) as Record<string, unknown>
  return (
    !holdsNoSecret(error) ||
    !holdsNoSecret(fields.error) ||
    !holdsNoSecret(fields.err) ||
    Object.values(fields).some(value => value instanceof Error)
  )
}

const placeOfField = (
  place: Place | undefined,
  record: Record<string, unknown>,
  key: string
): Place | undefined => {
  if (place === 'line') {
    if (key === 'context') {
      return 'context'
    }
    // The message of a line with an error quotes that error, after a label or
    // in another form. One that cannot be read counts as an error.
    return key === 'error' ||
      (key === 'message' &&
        readOrUnserializable(() => carriesError(record)) !== false)
      ? 'error'
      : undefined
  }
  const isErrorText =
    (place === 'context' && CONTEXT_ERROR_KEYS.has(key)) ||
    (place === 'error' && ERROR_TEXT_KEYS.has(key))
  return isErrorText ? 'error' : undefined
}

const walker = {
  array: (
    value: unknown[],
    inProgress: WeakSet<object>,
    rules?: RedactRules,
    place?: Place
  ): unknown[] => {
    let result: unknown[] | undefined

    for (const [index, original] of value.entries()) {
      const redacted = walker.value(original, inProgress, rules, place)
      if (result === undefined && redacted !== original) {
        result = value.slice(0, index)
      }
      result?.push(redacted)
    }

    return result ?? value
  },

  error: (
    originalError: Error,
    inProgress: WeakSet<object>,
    rules?: RedactRules
  ): Error & Record<string, unknown> => {
    // Libraries set `message` to an object; sinks expect text.
    const toText = (raw: unknown, place?: Place): string => {
      const walked = walker.value(raw, inProgress, rules, place)
      // A `toJSON` the walk leaves in place, as on a Date, writes new text.
      return typeof walked === 'string'
        ? walked
        : redactText(stringifyForLog(walked), rules)
    }
    // Each read once: a getter may throw, or return something else next time.
    const message = readOrUnserializable(() => originalError.message)
    const name = readOrUnserializable(() => originalError.name)
    const stack = readOrUnserializable(() => originalError.stack)
    const proto = Object.getPrototypeOf(originalError) as object
    const newError = Object.create(proto) as Error & Record<string, unknown>

    // Defined, not assigned: `DOMException` and getter-only subclasses have
    // accessor `name`/`message` on the prototype, and assigning through
    // them throws in strict mode. Native errors keep all three non-enumerable.
    const defineOwn = (key: string, value: unknown): void => {
      Object.defineProperty(newError, key, {
        configurable: true,
        enumerable: false,
        value,
        writable: true
      })
    }
    defineOwn('message', toText(message, 'error'))
    defineOwn('name', name === undefined ? name : toText(name))
    if (stack !== undefined) {
      defineOwn('stack', toText(stack, 'error'))
    }
    if (originalError instanceof DOMException) {
      // The copy has no DOMException internal slot, so the prototype's `code`
      // getter would throw on it; the console tree reads `.code` on errors.
      // A Proxy or an object made from the prototype has no slot either.
      defineOwn(
        'code',
        readOrUnserializable(() => originalError.code)
      )
    }

    // The copy keeps the class, so JSON would call the class's own method.
    const toJSON = readToJson(originalError)
    const hasToJson = typeof toJSON === 'function'
    if (hasToJson) {
      const plain = walker.toJson(
        originalError as unknown as { toJSON: () => unknown },
        inProgress,
        rules
      )
      defineOwn('toJSON', () => plain)
    }

    const errorRecord = originalError as unknown as Record<string, unknown>

    for (const key of ownNamesOrNone(errorRecord)) {
      if (
        key === 'message' ||
        key === 'name' ||
        key === 'stack' ||
        (hasToJson && key === 'toJSON')
      ) {
        continue
      }

      let descriptor: PropertyDescriptor | undefined
      try {
        descriptor = Object.getOwnPropertyDescriptor(errorRecord, key)
      } catch {
        descriptor = { enumerable: true, value: UNSERIALIZABLE_TEXT }
      }
      if (descriptor === undefined) {
        continue
      }

      let current: unknown = descriptor.value
      if (descriptor.get !== undefined || descriptor.set !== undefined) {
        // Read once, on the original: the copy has no internal state for the
        // getter to read, and what it returns is what a sink would write.
        try {
          current = descriptor.get?.call(originalError)
        } catch {
          current = UNSERIALIZABLE_TEXT
        }
      }

      const redactedValue = masksKeyValue(key, current, rules)
        ? REDACTED_TEXT
        : walker.field(
            key,
            current,
            inProgress,
            rules,
            ERROR_TEXT_KEYS.has(key) ? 'error' : undefined
          )

      Object.defineProperty(newError, key, {
        configurable: descriptor.configurable,
        enumerable: descriptor.enumerable,
        value: redactedValue,
        writable: descriptor.writable ?? descriptor.set !== undefined
      })
    }

    return newError
  },

  field: (
    key: unknown,
    value: unknown,
    inProgress: WeakSet<object>,
    rules?: RedactRules,
    place?: Place
  ): unknown =>
    isTraceId(key, value)
      ? redactCallerPatterns(value, rules)
      : walker.value(value, inProgress, rules, place),

  map: (
    value: Map<unknown, unknown>,
    inProgress: WeakSet<object>,
    rules?: RedactRules
  ): Map<unknown, unknown> => {
    const result = new Map<unknown, unknown>()
    for (const [key, entry] of value) {
      const sensitive =
        typeof key === 'string' && masksKeyValue(key, entry, rules)
      result.set(
        key,
        sensitive ? REDACTED_TEXT : walker.field(key, entry, inProgress, rules)
      )
    }
    return result
  },

  object: (
    value: object,
    inProgress: WeakSet<object>,
    rules?: RedactRules,
    place?: Place
  ): unknown => {
    if (value instanceof Date) {
      return value
    }

    if (inProgress.has(value)) {
      return CIRCULAR_TEXT
    }

    if (depth >= MAX_DEPTH) {
      return DEPTH_TEXT
    }

    // These types expose their contents only through iteration or toJSON(),
    // so the key walk below would return them unchanged.
    if (value instanceof Headers) {
      return redactHeaders(value, rules)
    }

    if (value instanceof URLSearchParams) {
      return redactSearchParams(value, rules)
    }

    if (value instanceof URL) {
      try {
        return new URL(redactRequestUrl(value.href, rules))
      } catch {
        return REDACTED_TEXT
      }
    }

    if (value instanceof Map) {
      return withReentrancyGuard(value, inProgress, () =>
        walker.map(value, inProgress, rules)
      )
    }

    if (value instanceof Set) {
      return withReentrancyGuard(value, inProgress, () =>
        walker.set(value, inProgress, rules)
      )
    }

    if (value instanceof Error) {
      return withReentrancyGuard(value, inProgress, () =>
        walker.error(value, inProgress, rules)
      )
    }

    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
      return value
    }

    const toJSON = readToJson(value)
    if (toJSON === UNREADABLE) {
      return UNSERIALIZABLE_TEXT
    }
    if (typeof toJSON === 'function') {
      return withReentrancyGuard(value, inProgress, () =>
        walker.toJson(
          value as { toJSON: () => unknown },
          inProgress,
          rules,
          place
        )
      )
    }

    if (Array.isArray(value)) {
      return withReentrancyGuard(value, inProgress, () =>
        walker.array(value, inProgress, rules, place)
      )
    }

    return withReentrancyGuard(value, inProgress, () =>
      walker.record(value as Record<string, unknown>, inProgress, rules, place)
    )
  },

  record: (
    recordValue: Record<string, unknown>,
    inProgress: WeakSet<object>,
    rules?: RedactRules,
    place?: Place
  ): unknown => {
    const boxed = unboxString(recordValue)
    if (boxed !== undefined) {
      return walker.value(boxed, inProgress, rules, place)
    }
    let keys: string[]
    try {
      keys = Object.keys(recordValue)
    } catch {
      return UNSERIALIZABLE_TEXT
    }
    let entries: [string, unknown][] | undefined

    for (const [index, key] of keys.entries()) {
      let original: unknown
      let unreadable = false
      try {
        original = recordValue[key]
      } catch {
        unreadable = true
      }
      const sensitive = masksRecordValue(recordValue, key, original, rules)
      let redacted: unknown = REDACTED_TEXT
      if (unreadable) {
        redacted = UNSERIALIZABLE_TEXT
      } else if (!sensitive) {
        redacted = walker.field(
          key,
          original,
          inProgress,
          rules,
          placeOfField(place, recordValue, key)
        )
      }

      if (
        entries === undefined &&
        (sensitive || unreadable || redacted !== original)
      ) {
        entries = keys
          .slice(0, index)
          .map((priorKey): [string, unknown] => [
            priorKey,
            recordValue[priorKey]
          ])
      }
      entries?.push([key, redacted])
    }

    return entries ? Object.fromEntries(entries) : recordValue
  },

  set: (
    value: Set<unknown>,
    inProgress: WeakSet<object>,
    rules?: RedactRules
  ): Set<unknown> =>
    new Set(Array.from(value, item => walker.value(item, inProgress, rules))),

  toJson: (
    value: { toJSON: () => unknown },
    inProgress: WeakSet<object>,
    rules?: RedactRules,
    place?: Place
  ): unknown => {
    let plain: unknown
    try {
      plain = value.toJSON()
    } catch {
      return UNSERIALIZABLE_TEXT
    }
    const toJsonReturnedItself = plain === value
    if (toJsonReturnedItself) {
      return walker.record(
        value as unknown as Record<string, unknown>,
        inProgress,
        rules,
        place
      )
    }
    return walker.value(plain, inProgress, rules, place)
  },

  value: (
    value: unknown,
    inProgress: WeakSet<object>,
    rules?: RedactRules,
    place?: Place
  ): unknown => {
    if (typeof value === 'string') {
      return place === 'error'
        ? redactErrorText(value, rules)
        : redactText(value, rules)
    }

    if (value === null || typeof value !== 'object') {
      return value
    }

    // A revoked Proxy, or one whose traps throw, fails the first type check.
    try {
      return walker.object(value, inProgress, rules, place)
    } catch {
      return UNSERIALIZABLE_TEXT
    }
  }
}

/** `value` is the data of one log line; the text of its error is read closer. */
export const redact = <T>(value: T, rules?: RedactRules): T =>
  walker.value(value, new WeakSet(), rules, 'line') as T

/** The part of a request the log sinks read. */
export type LoggedRequest = Pick<Request, 'headers' | 'method' | 'url'>

/**
 * The request URL, method and headers with the same string redaction as
 * {@link redact}. Headers are redacted on first read, since most formats never
 * print one. The original request is left untouched.
 */
export const redactRequest = (
  request: Request,
  rules?: RedactRules
): LoggedRequest => {
  let headers: Headers | undefined
  const path = jobPath(request)
  const redactedPath =
    path === undefined
      ? undefined
      : redactText(maskPathParametersInPath(path, rules?.keys), rules)
  const copy = {
    get headers() {
      headers ??= redactHeaders(request.headers, rules)
      return headers
    },
    method: redactText(request.method, rules),
    url:
      redactedPath === undefined
        ? redactSerializedUrl(request.url, rules)
        : jobUrl(redactedPath)
  }
  return redactedPath === undefined ? copy : markJobCopy(copy, redactedPath)
}
