import { Buffer } from 'node:buffer'
import { defineField } from './define-field'
import { stringifyForLog, unboxPrimitive } from './json'
import { FREE_LENGTH, LineBudget } from './line-budget'
import { canReadStack } from './stack'
import { jobPath, jobUrl, markJobCopy } from './synthetic-request'
import {
  CIRCULAR_TEXT,
  DEPTH_TEXT,
  readKey,
  readOrUnserializable,
  REPEATED_TEXT,
  UNSERIALIZABLE_TEXT
} from './unserializable'

export interface RedactRules {
  keys?: readonly string[]
  patterns?: readonly RegExp[]
}

export const REDACTED_TEXT = '[REDACTED]'

/** Where a secret starts and where it ends, past its last character. */
type Span = readonly [start: number, end: number]

/** What a rule finds in most texts: a new array for each would be most of what a line allocates. */
const NOTHING: readonly never[] = []

/**
 * `spans` by start, each run of overlapping ones as one. Spans that only touch
 * stay apart, as two keys masked one after the other do.
 */
const mergeSpans = (spans: readonly Span[]): readonly Span[] => {
  if (spans.length < 2) {
    return spans
  }
  const runs: Span[] = []
  for (const span of spans.toSorted((x, y) => x[0] - y[0])) {
    const last = runs.at(-1)
    if (last === undefined || span[0] >= last[1]) {
      runs.push(span)
    } else if (span[1] > last[1]) {
      runs[runs.length - 1] = [last[0], span[1]]
    }
  }
  return runs
}

/** Writes one `[REDACTED]` for each run of overlapping `spans`. */
const maskSpans = (text: string, spans: readonly Span[]): string => {
  if (spans.length === 0) {
    return text
  }
  let result = ''
  let copiedTo = 0
  for (const [start, end] of mergeSpans(spans)) {
    result += `${text.slice(copiedTo, start)}${REDACTED_TEXT}`
    copiedTo = end
  }
  return `${result}${text.slice(copiedTo)}`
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

const DEFAULT_REDACT_KEYS = [
  'authorization',
  'proxy-authorization',
  'bearer',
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
const ACRONYM_BOUNDARY_REGEX = /(?<before>[A-Z])(?<after>[A-Z][a-z])/gu

/**
 * `key` in lower case with `-` between its words, in two forms. The last
 * capital of a run starts the next word in the first (`DBPassword` is
 * `db-password`), but not in the second, where `PASSWord` is one word.
 */
const normalizeKeyName = (key: string): readonly [string, string] => {
  const words = key.replaceAll(CAMEL_CASE_BOUNDARY_REGEX, '$<before>-$<after>')
  const split = words.replaceAll(ACRONYM_BOUNDARY_REGEX, '$<before>-$<after>')
  return [
    split.replaceAll('_', '-').toLowerCase(),
    words.replaceAll('_', '-').toLowerCase()
  ]
}

const KEY_QUALIFIERS =
  'access|api|auth|encryption|functions|master|private|signing'
/**
 * A listed name, or one with a word that names a secret anywhere, as its last
 * word, or in its last word when that is two written as one, such as
 * `pgpassword`, `accesstoken` or `privatekey`. A bare `key` ends `monkey` and
 * `idempotencykey`, so what qualifies it is listed. A phrase with a space in
 * it is not a word. The plural of a token is a count, as in `inputTokens`.
 */
const SENSITIVE_NAME_REGEX = new RegExp(
  [
    `^(?:${DEFAULT_REDACT_KEYS.join('|')})$`,
    '(?:^|-)(?:authorization|jwt|passphrase|passwd|password|secret)(?:-|$)',
    `(?:^|-)(?:cookie|signature|token|(?:${KEY_QUALIFIERS})-keys?)$`,
    String.raw`(?:^|-)[a-z\d]*(?:(?:password|passwd|secret|(?:secret|${KEY_QUALIFIERS})key)s?|(?:access|api|auth|bearer|csrf|id|refresh|session|xsrf)token)$`
  ].join('|'),
  'u'
)
/** Starts only at the first digit, or a long number would be read again from each. */
const TRAILING_DIGITS_REGEX = /(?<before>^|\D)\d+$/u

/** `password2` and `API_KEY_2` name the same kind of value as without a number. */
const withoutNumbers = (name: string): string =>
  name
    .split('-')
    .map(part => part.replace(TRAILING_DIGITS_REGEX, '$<before>'))
    .filter(part => part !== '')
    .join('-')

const KEY_SEGMENT_SEPARATOR_REGEX = /(?:[.:[\]]|[?&;#](?!\s))+[$@]?|^[$@]/u
const INDEX_SEGMENT_REGEX = /^\d*$/u

/**
 * Flattened attributes join with `.` and form or query names with `[ ]`, so
 * only the last segment names the value: `k8s.secret.name` is a name, while
 * `user.password` and `token[0]` hold a secret. An SQL parameter starts with
 * `$`, `@` or `:`; a `@` further in is part of a name, as in `cookie@1.0.2`.
 * A URL joined or escaped badly leaves a mark or a space in a name: the query
 * of `/cb??a=1&amp;token=…` holds `?a` and `amp;token`. A mark before a space
 * is prose, as in `Privacy & cookies`.
 */
const leafOfKey = (key: string): string =>
  key
    .split(KEY_SEGMENT_SEPARATOR_REGEX)
    .map(segment => segment.trim())
    .findLast(segment => !INDEX_SEGMENT_REGEX.test(segment)) ?? key

/**
 * A trace or span id. Each B3 header is here twice: `x-b3-traceid`, and
 * `X-B3-TraceId` split into words. A dotted attribute can stand behind any
 * prefix: `id` alone does not name a trace, and `parent.id` is also the parent
 * of a comment or an order.
 */
const TRACE_ID_NAME_REGEX =
  /^(?:(?:parent-)?span-id|trace-id|x-b3-(?:trace-?id|(?:parent-)?span-id|(?:parent)?spanid)|x-datadog-(?:parent|trace)-id)$|(?:^|[.:[\]])(?:span|trace|(?:span|trace|transaction)\.parent)\.id$/u

const TRACEPARENT_NAME_REGEX = /^trace-?parent$/u
const VERSION_NAME_REGEX = /(?:^|-)version$/u

interface KeyName {
  forms: readonly [string, string]
  isSensitive: boolean
  isTraceId: boolean
  isTraceparent: boolean
  isVersion: boolean
  /** Of the last part of a joined key, and else the same as `forms`. */
  leafForms: readonly [string, string]
}

/**
 * A program logs the same few field names on every record, so the answer for
 * a name is kept. Query and header names come from the client, so a long name
 * is not kept and the map is emptied when it fills.
 */
const keyNames = new Map<string, KeyName>()
const MAX_KEY_NAMES = 1024
const MAX_KEPT_NAME_LENGTH = 64

/** A string cut from a text keeps the whole text in memory, so what is kept for later is copied. */
const copyText = (text: string): string => Buffer.from(text).toString()

const readKeyName = (source: string): KeyName => {
  let name = keyNames.get(source)
  if (name === undefined) {
    const isKept = source.length <= MAX_KEPT_NAME_LENGTH
    const key = isKept ? copyText(source) : source
    const forms = normalizeKeyName(key)
    const leaf = leafOfKey(key)
    const leafForms = leaf === key ? forms : normalizeKeyName(leaf)
    const all = [...new Set([...forms, ...leafForms])]
    name = {
      forms,
      isSensitive: all.some(form =>
        SENSITIVE_NAME_REGEX.test(withoutNumbers(form))
      ),
      isTraceId: all.some(form => TRACE_ID_NAME_REGEX.test(form)),
      isTraceparent: forms.some(form => TRACEPARENT_NAME_REGEX.test(form)),
      isVersion: all.some(form => VERSION_NAME_REGEX.test(form)),
      leafForms
    }
    if (isKept) {
      if (keyNames.size >= MAX_KEY_NAMES) {
        keyNames.clear()
      }
      keyNames.set(key, name)
    }
  }
  return name
}

/** The caller's `redactKeys` in both forms, and as written. */
interface ListedKeys {
  forms: readonly [Set<string>, Set<string>]
  source: readonly string[]
}

const listedKeys = new WeakMap<readonly string[], ListedKeys>()

/**
 * `redactKeys` is checked against every record key, query name and header, so
 * each array is normalized once. The caller owns the array and may edit it, so
 * what was kept is used only while the array still holds the same names.
 */
const readListedKeys = (keys: readonly string[]): ListedKeys => {
  const kept = listedKeys.get(keys)
  if (
    kept?.source.length === keys.length &&
    keys.every((key, index) => key === kept.source[index])
  ) {
    return kept
  }
  const names = keys.map(normalizeKeyName)
  const listed: ListedKeys = {
    forms: [
      new Set(names.map(([split]) => split)),
      new Set(names.map(([, joined]) => joined))
    ],
    source: [...keys]
  }
  listedKeys.set(keys, listed)
  return listed
}

/** Whether the caller's `redactKeys` hold a name or its last part, built in or not. */
const isListed = (name: KeyName, extraKeys?: readonly string[]): boolean => {
  if (extraKeys === undefined || extraKeys.length === 0) {
    return false
  }
  const { forms } = readListedKeys(extraKeys)
  const holds = ([split, joined]: readonly [string, string]): boolean =>
    forms[0].has(split) || forms[1].has(joined)
  return holds(name.forms) || holds(name.leafForms)
}

export const isSensitiveKey = (
  key: string,
  extraKeys?: readonly string[]
): boolean => {
  const name = readKeyName(key)
  return name.isSensitive || isListed(name, extraKeys)
}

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

/**
 * Every match of a global `pattern`. `matchAll` copies the pattern on each
 * call, which costs ten times a search that finds nothing.
 */
const matchesOf = (
  text: string,
  pattern: RegExp
): readonly RegExpExecArray[] => {
  let matches: RegExpExecArray[] | undefined
  pattern.lastIndex = 0
  for (
    let match = pattern.exec(text);
    match !== null;
    match = pattern.exec(text)
  ) {
    matches ??= []
    matches.push(match)
    // A pattern that is only a lookahead stays where it matched.
    pattern.lastIndex = Math.max(pattern.lastIndex, match.index + 1)
  }
  return matches ?? NOTHING
}

/** What `read` finds in the matches of a global `pattern`. */
const spansOf = (
  text: string,
  pattern: RegExp,
  read: (match: RegExpExecArray) => Span | undefined
): readonly Span[] => {
  let spans: Span[] | undefined
  for (const match of matchesOf(text, pattern)) {
    const span = read(match)
    if (span !== undefined) {
      spans ??= []
      spans.push(span)
    }
  }
  return spans ?? NOTHING
}

/** Where the run of characters that match `pattern` and ends at `end` starts. */
const runStart = (text: string, end: number, pattern: RegExp): number => {
  let start = end
  while (start > 0 && pattern.test(text.charAt(start - 1))) {
    start -= 1
  }
  return start
}

const PEM_BEGIN = '-----BEGIN '
const PEM_DASHES = '-----'
/** An encapsulation line without the dashes that close it, if any do on its line. */
const PEM_LINE_REGEX =
  /-----(?<kind>BEGIN|END) (?<label>[^\r\n]*?)(?=-----|[\r\n]|$)/gu

/**
 * Each private key, from its header to the first end line with such a label.
 * The end line of another label is passed over. One that does not close on its
 * line, or none at all, runs the key to the end of the text.
 */
const privateKeySpans = (text: string): readonly Span[] => {
  const spans: Span[] = []
  let start = -1
  let readTo = 0
  for (const { 0: line, groups, index } of matchesOf(text, PEM_LINE_REGEX)) {
    const end = index + line.length + PEM_DASHES.length
    const isClosed = text.startsWith(PEM_DASHES, index + line.length)
    const isPrivate = isClosed && line.endsWith('PRIVATE KEY')
    const isBegin = groups?.kind === 'BEGIN'
    if (index < readTo || isBegin !== (start === -1)) {
      continue
    }
    if (!(isBegin || isClosed)) {
      break
    }
    if (isPrivate) {
      if (isBegin) {
        start = index
      } else {
        spans.push([start, end])
        start = -1
      }
      readTo = end
    }
  }
  return start === -1 ? spans : [...spans, [start, text.length]]
}

/**
 * Keys with a documented prefix, after a character outside the key alphabet or
 * the dashes that end a private key. Otherwise every prefix inside a long run
 * is a start whose scan runs to the end of the run, which is quadratic. What
 * stands before is matched and written back, here and below: JavaScriptCore
 * does not compile a pattern with a lookbehind, and one is forty times slower.
 */
const PROVIDER_KEY_REGEX =
  /(?<before>^|[^\w-]|-----)(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_\w{22,}|npm_[A-Za-z0-9]{36,}|sk-(?:ant|proj)-[\w-]{20,}|[rs]k_live_[A-Za-z0-9]{16,}|(?:xox[abp]-|xapp-\d-)[A-Za-z0-9-]{10,}|A[KS]IA[A-Z0-9]{16}\b)/gu

/** A match without what its `before` group matched. */
const spanAfterMark = ({ 0: match, groups, index }: RegExpExecArray): Span => [
  index + (groups?.before?.length ?? 0),
  index + match.length
]

const keySpans = (text: string): readonly Span[] => {
  const keys = spansOf(text, PROVIDER_KEY_REGEX, spanAfterMark)
  return text.includes(PEM_BEGIN) ? [...privateKeySpans(text), ...keys] : keys
}

/**
 * `spans` of a text in which each of `runs` is written as one marker, as spans
 * of the text without markers. A span that takes in part of a marker takes in
 * the whole run.
 */
const spansUnder = (
  spans: readonly Span[],
  runs: readonly Span[]
): readonly Span[] => {
  let next = 0
  // How far the text without markers is ahead after the runs before `next`.
  let ahead = 0
  const textSpan = (at: number): Span => {
    for (; next < runs.length; next += 1) {
      const run = runs[next] as Span
      const markerEnd = run[0] - ahead + REDACTED_TEXT.length
      if (at < markerEnd) {
        return at < run[0] - ahead ? [at + ahead, at + ahead + 1] : run
      }
      ahead = run[1] - markerEnd
    }
    return [at + ahead, at + ahead + 1]
  }
  return mergeSpans(spans).map(([start, end]): Span => {
    const [from] = textSpan(start)
    return [from, textSpan(end - 1)[1]]
  })
}

const patternSpans = (text: string, pattern: RegExp): readonly Span[] =>
  text.search(pattern) === -1
    ? NOTHING
    : Array.from(text.matchAll(pattern), ({ 0: match, index }): Span => [
        index,
        index + match.length
      ]).filter(([start, end]) => end > start)

/**
 * `text` with its `keys` and every match of `patterns` masked. Each pattern is
 * matched on the text where what is masked so far is a marker, so a match can
 * start beside one. In a text with a key it is also matched on the text as
 * logged, where a match can take in the key and the text beside it (an access
 * key id and its secret). No pattern is matched on its own markers, which would
 * write a marker inside a marker.
 */
const maskPatterns = (
  text: string,
  keys: readonly Span[],
  patterns: readonly RegExp[] = NOTHING
): string => {
  let runs = mergeSpans(keys)
  let masked = maskSpans(text, runs)
  for (const pattern of patterns) {
    const found = spansUnder(patternSpans(masked, pattern), runs)
    const beside = keys.length > 0 ? patternSpans(text, pattern) : NOTHING
    if (found.length + beside.length > 0) {
      runs = mergeSpans([...runs, ...found, ...beside])
      masked = maskSpans(text, runs)
    }
  }
  return masked
}

/** What ends the host of a URL in JSON, in HTML or before a pair, whose value may hold an `@`: `amqp://u:p@h;password=a@b`. */
const URL_HOST_END_REGEX = /["<>]|[;&](?=(?<name>[^\s=&;"<>@]*))\k<name>=/gu
/** A port that ends a JSON string, when another string starts before any `@`. */
const URL_JSON_PORT_REGEX =
  /^\d{1,5}\\*"[,:}\]](?=(?<between>[^"@]*))\k<between>"/u
/**
 * The authority of a URL, its `user:password@host:port`, read ahead: the `:`
 * that ends one can start the next URL's `://`. A key that runs into a scheme
 * is masked with it, so the `]` of a marker counts as one.
 */
const URL_AUTHORITY_REGEX =
  /(?:[a-z][\d+.-]*|\]):\/\/(?=(?<authority>[^\s/?#]*))/giu

/** Where the first host end at or after `from` is, or the length. */
const nextHostEnd = (authority: string, from: number): number => {
  URL_HOST_END_REGEX.lastIndex = from
  return URL_HOST_END_REGEX.exec(authority)?.index ?? authority.length
}

/**
 * The password of each URL (the user part may be empty, as in a Redis URL); a
 * password is a secret whatever it looks like. It is read as `new URL()` reads
 * it, from the first `:` to the last `@`, so a raw `@` in it does not leave its
 * end in the log. A `"`, `<` or `>` can stand in a password too, so it ends the
 * authority only after an `@` or a port. Without that, compact JSON would lose
 * the fields between a URL and a later email. A pair such as `;token=` ends it
 * only after an `@`.
 */
const urlPasswordSpan = (match: RegExpExecArray): Span | undefined => {
  const { authority = '' } = match.groups ?? {}
  const colon = authority.indexOf(':')
  const start = colon + 1
  if (
    colon === -1 ||
    nextHostEnd(authority, authority.indexOf('@')) < colon ||
    URL_JSON_PORT_REGEX.test(authority.slice(start))
  ) {
    return
  }
  const hostEnd = nextHostEnd(authority, authority.indexOf('@', start))
  const at = authority.lastIndexOf('@', hostEnd)
  const offset = match.index + match[0].length
  return at > start ? [offset + start, offset + at] : undefined
}

/**
 * Letters by their ranges, all below U+10000: JavaScriptCore takes quadratic
 * time to give back the characters of a class such as `\p{L}`, which holds
 * some above it.
 */
const LATIN_LETTERS = String.raw`a-zA-Z\u00C0-\u024F\u1E00-\u1EFF`
const OTHER_LETTERS = String.raw`\u0370-\u1DFF\u1F00-\u1FFF\u3040-\uD7FF`
const ACCENTS = String.raw`\u0300-\u036F`
// Local part ≤64, domain ≤253, TLD 2–63 (RFC 5321 / 1035-ish limits; bounded to avoid ReDoS)
const EMAIL_LOCAL_MAX = 64
/** Latin letters first, here and in the domain: Thai or Chinese prose can touch an address with no space between. */
const EMAIL_LATIN_REGEX = new RegExp(
  String.raw`[${LATIN_LETTERS}${ACCENTS}\d._%+-]`,
  'u'
)
const EMAIL_LOCAL_REGEX = new RegExp(
  String.raw`[${LATIN_LETTERS}${OTHER_LETTERS}${ACCENTS}\d._%+-]`,
  'u'
)
const EMAIL_DOMAIN_REGEX = new RegExp(
  `@(?:${[
    String.raw`[${LATIN_LETTERS}${ACCENTS}\d.-]{1,253}\.[${LATIN_LETTERS}]{2,63}`,
    String.raw`[${LATIN_LETTERS}${OTHER_LETTERS}${ACCENTS}\d.-]{1,253}\.(?:[${LATIN_LETTERS}]{2,63}|[${OTHER_LETTERS}]{2,63})`
  ].join('|')})`,
  'gu'
)

/**
 * Each email, read outwards from its `@`. A pattern for the whole address
 * tries a match from every word of a stack trace, which made it the slowest
 * rule there.
 */
const emailSpans = (text: string): readonly Span[] => {
  const spans: Span[] = []
  let readTo = 0
  for (const { 0: domain, index } of matchesOf(text, EMAIL_DOMAIN_REGEX)) {
    const latin = runStart(text, index, EMAIL_LATIN_REGEX)
    const local =
      latin < index ? latin : runStart(text, index, EMAIL_LOCAL_REGEX)
    const start = Math.max(local, readTo, index - EMAIL_LOCAL_MAX)
    if (start < index) {
      readTo = index + domain.length
      spans.push([start, readTo])
    }
  }
  return spans
}

const DIGIT_DOT_DIGIT_REGEX = /\d\.\d/u
const IPV4 = String.raw`(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)`
/** After a `/` it is a version, as in `Chrome/120.0.0.0`, unless that `/` starts the host of a URL. */
const IPV4_REGEX = new RegExp(
  String.raw`(?<before>^|:\/\/|[^\w/.])${IPV4}(?![\w.])`,
  'gu'
)
const ipv4Spans = (text: string): readonly Span[] =>
  DIGIT_DOT_DIGIT_REGEX.test(text)
    ? spansOf(text, IPV4_REGEX, spanAfterMark)
    : NOTHING

/**
 * Every IPv6 address holds one of these. The address pattern tries every hex
 * letter in the text, which made it the slowest rule on a stack trace.
 */
const IPV6_COLONS_REGEX = /:(?::|(?:[0-9a-fA-F]{1,4}:){6})/u
const IPV6_REGEX =
  /(?<before>^|[^\w:])(?:(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,7}:(?:[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{1,4}){0,6})?|::(?:[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{1,4}){0,6}))(?![\w:])/gu
const ipv6Spans = (text: string): readonly Span[] =>
  IPV6_COLONS_REGEX.test(text)
    ? spansOf(text, IPV6_REGEX, spanAfterMark)
    : NOTHING

/** Country codes by IBAN length, from the SWIFT IBAN Registry (release 101). */
const IBAN_COUNTRIES: Readonly<Record<number, string>> = {
  15: 'NO',
  16: 'BE',
  18: 'DK|FI|FK|FO|GL|NL|SD',
  19: 'MK|SI',
  20: 'AT|BA|EE|KZ|LT|LU|MN|XK',
  21: 'CH|HR|LI|LV',
  22: 'BG|BH|CR|DE|GB|GE|IE|ME|RS|VA',
  23: 'AE|GI|IL|IQ|OM|SO|TL',
  24: 'AD|CZ|ES|MD|PK|RO|SA|SE|SK|TN|VG',
  25: 'LY|PT|ST',
  26: 'IS|TR',
  27: 'BI|DJ|FR|GR|IT|MC|MR|SM',
  28: 'AL|AZ|BY|CY|DO|GT|HN|HU|LB|NI|PL|SV',
  29: 'BR|EG|PS|QA|UA',
  30: 'JO|KW|MU|YE',
  31: 'MT|SC',
  32: 'LC',
  33: 'RU'
}
/**
 * An IBAN of its country's length, compact or in groups of four split by
 * single spaces, as it is printed. Read ahead, because an IBAN can start at a
 * later group of a candidate whose check digits are wrong.
 */
const IBAN_REGEX = new RegExp(
  String.raw`\b(?=[A-Z]{2}(?!0[01]|99)\d\d)(?=(?<iban>(?:${Object.entries(
    IBAN_COUNTRIES
  )
    .map(([length, countries]) => {
      const rest = Number(length) % 4
      const groups = String.raw`(?:${countries})\d\d(?: ?[A-Z0-9]{4}){${Math.floor(Number(length) / 4) - 1}}`
      return rest === 0 ? groups : `${groups} ?[A-Z0-9]{${rest}}`
    })
    .join('|')})(?!\w)))`,
  'gu'
)

/**
 * ISO 7064 MOD 97-10: the first four characters move to the end, a letter
 * reads as 10 to 35, and the number leaves 1.
 */
const passesMod97 = (iban: string): boolean => {
  const compact = iban.replaceAll(' ', '')
  const digits = Array.from(`${compact.slice(4)}${compact.slice(0, 4)}`, char =>
    Number.parseInt(char, 36)
  )
  return BigInt(digits.join('')) % 97n === 1n
}

const ibanSpans = (text: string): readonly Span[] =>
  spansOf(text, IBAN_REGEX, ({ groups, index }) => {
    const { iban = '' } = groups ?? {}
    return passesMod97(iban) ? [index, index + iban.length] : undefined
  })

/**
 * About one digit string in ten passes the Luhn check, so a number counts as a
 * card only with a network's prefix and length. Snowflake ids and millisecond
 * timestamps start with `1`, which no network uses. In order: Visa;
 * Mastercard; American Express; Discover, UnionPay, JCB and Mir; Diners Club;
 * Maestro, which takes in Verve and Elo; RuPay and Troy.
 */
const CARD_REGEX = new RegExp(
  `^(?:${[
    String.raw`4\d{12}(?:\d{3}){0,2}`,
    String.raw`(?:5[1-5]\d\d|222[1-9]|22[3-9]\d|2[3-6]\d\d|27[01]\d|2720)\d{12}`,
    String.raw`3[47]\d{13}`,
    String.raw`(?:6011|64[4-9]\d|6[25]\d\d|35(?:2[89]|[3-8]\d)|220[0-4])\d{12,15}`,
    String.raw`3(?:0[0-5]|[689]\d)\d{11,16}`,
    String.raw`(?:5[06-9]|6[37])\d{11,17}`,
    String.raw`(?:60|8[12])\d{14}|9792\d{12}`
  ].join('|')})$`,
  'u'
)
const CARD_MIN_DIGITS = 13
const CARD_MAX_DIGITS = 19

/**
 * Where the longest card that starts with the group at `first` ends, or 0. The
 * Luhn check doubles every second digit from the right, so there are two sums:
 * of the digits so far, and of the same digits when another one follows.
 */
const cardEnd = (groups: readonly RegExpExecArray[], first: number): number => {
  let digits = ''
  let end = 0
  let sum = 0
  let sumBeforeNext = 0
  for (const { 0: group, index } of groups.slice(
    first,
    first + CARD_MAX_DIGITS
  )) {
    digits += group
    if (digits.length > CARD_MAX_DIGITS) {
      break
    }
    for (const char of group) {
      const digit = Number(char)
      const doubled = digit > 4 ? digit * 2 - 9 : digit * 2
      ;[sum, sumBeforeNext] = [sumBeforeNext + digit, sum + doubled]
    }
    if (
      digits.length >= CARD_MIN_DIGITS &&
      sum % 10 === 0 &&
      CARD_REGEX.test(digits)
    ) {
      end = index + group.length
    }
  }
  return end
}

/**
 * A whole run of digit groups, however long, with any separators after it. A
 * pattern that stops at the first 13 digits it can take cuts a card written
 * one digit at a time short, and starts in the number written before a card
 * instead of at the card. One character class, because a repeated group keeps
 * a backtrack entry per digit and gives up on a very long run.
 */
const DIGIT_RUN_REGEX = /\b\d[\d -]{12,}/gu
const DIGIT_GROUP_REGEX = /\d+/gu
const DIGIT_IN_WORD_REGEX = /\d\w/u
const UUID_REGEX =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/giu
const UUID_LENGTH = 36
/** Stands for a UUID, whose digit groups, joined across its hyphens, can make a card number. */
const UUID_BLANK = '_'.repeat(UUID_LENGTH)

/**
 * A card is a window of whole digit groups inside a run, so `id 12` in front
 * of a card or a CVV after it does not hide the card. Every group is tried as
 * a start and the longest card from it is taken, so a shorter prefix, or a
 * window that passes the check by chance and ends inside a card, does not
 * leave the card's last digits in the log.
 */
const cardSpans = (source: string): readonly Span[] => {
  if (source.search(DIGIT_RUN_REGEX) === -1) {
    return NOTHING
  }
  const text = source.replaceAll(UUID_REGEX, UUID_BLANK)
  const spans: Span[] = []
  for (const { 0: run, index: offset } of matchesOf(text, DIGIT_RUN_REGEX)) {
    const groups = [...matchesOf(run, DIGIT_GROUP_REGEX)]
    const runEnd = offset + run.length
    // A group that runs into a word, as in `12ab`, is not a number of its own.
    if (DIGIT_IN_WORD_REGEX.test(text.slice(runEnd - 1, runEnd + 1))) {
      groups.pop()
    }
    for (const [first, { 0: group, index: start }] of groups.entries()) {
      // No network has a number that starts with 0 or 1.
      const end = group < '2' ? 0 : cardEnd(groups, first)
      if (end > 0) {
        spans.push([offset + start, offset + end])
      }
    }
  }
  return spans
}

/**
 * `REDACTED_TEXT` as a pattern. Its `[` is outside every token alphabet, so
 * where a pattern takes either the marker or a token character, only one of
 * the two can match at each position.
 */
const MARKER_SOURCE = String.raw`\[REDACTED\]`
/**
 * A part may start with a marker: a provider key there is masked before this
 * runs, and the rest is still a secret. A marker further in is another value
 * that ran into the token, and the token ends before it.
 */
const JWT_PART_SOURCE = String.raw`\.(?:${MARKER_SOURCE})?[\w-]*`
/**
 * A signed token, whose signature is empty when it is unsecured, or the five
 * parts of an encrypted one. More parts are those of a token joined to it.
 */
const JWT_REGEX = new RegExp(
  String.raw`(?<before>^|[^\w-])eyJ[\w-]+(?:\.eyJ[\w-]+${JWT_PART_SOURCE}|(?:${JWT_PART_SOURCE}){4}(?:\.[\w-]+){0,12})`,
  'gu'
)
const tokenSpans = (text: string): readonly Span[] =>
  text.includes('eyJ') ? spansOf(text, JWT_REGEX, spanAfterMark) : NOTHING

/**
 * In the order they run. IBANs go before cards: the digit groups of one can
 * make a card number, and masking those alone would leave the rest of it.
 */
const SHAPE_RULES = [ipv4Spans, ipv6Spans, ibanSpans, cardSpans, tokenSpans]
const shapeSpans = (text: string): readonly Span[] =>
  SHAPE_RULES.flatMap(spansIn => spansIn(text))

const HTTP_TOKEN_CHAR = String.raw`[\w\-.~+/]`
/**
 * A token of at least 8 characters, or one that holds a marker: the rules
 * before this one mask a key, an email, an address or a card inside a token
 * and leave the rest of it.
 */
const HTTP_CREDENTIAL_REGEX = new RegExp(
  String.raw`\b(?<scheme>[Bb]earer|[Bb]asic)\s+(?<token>(?:${HTTP_TOKEN_CHAR}*(?:${MARKER_SOURCE}${HTTP_TOKEN_CHAR}*)+|${HTTP_TOKEN_CHAR}{8,})=*)`,
  'gu'
)
const TRAILING_SCHEME_REGEX = /\b(?:[Bb]earer|[Bb]asic)$/u
const WHITESPACE_REGEX = /\s/u
/** No `i` flag, under which `[A-Z]` would match every lowercase letter too. */
const CREDENTIAL_REGEX = new RegExp(
  String.raw`${MARKER_SOURCE}|[\d\-.~+/]|\w[A-Z]`,
  'u'
)

/**
 * A token can run into the next credential, as in
 * `Bearer [REDACTED]/Basic dXNlcjpwYXNz`. It ends before that scheme, and the
 * search goes on from there, so the second credential is masked too.
 */
const redactHttpCredentials = (text: string): string => {
  let result = ''
  let copiedTo = 0
  HTTP_CREDENTIAL_REGEX.lastIndex = 0
  let match = HTTP_CREDENTIAL_REGEX.exec(text)
  while (match !== null) {
    const { scheme = '', token = '' } = match.groups ?? {}
    let end = HTTP_CREDENTIAL_REGEX.lastIndex
    let secret = token
    if (WHITESPACE_REGEX.test(text.charAt(end))) {
      secret = token.replace(TRAILING_SCHEME_REGEX, '')
      end -= token.length - secret.length
      HTTP_CREDENTIAL_REGEX.lastIndex = end
    }
    if (CREDENTIAL_REGEX.test(secret)) {
      result += `${text.slice(copiedTo, match.index)}${scheme} ${REDACTED_TEXT}`
      copiedTo = end
    }
    match = HTTP_CREDENTIAL_REGEX.exec(text)
  }
  return `${result}${text.slice(copiedTo)}`
}

const SHORT_SECRET_REGEX = /[:@.\s]/u
/** Whether `text` is too short for a card or a key and has nothing that every other secret has, or is one UUID, as most request ids are. */
const holdsNoShape = (text: string): boolean =>
  text.length < CARD_MIN_DIGITS
    ? !SHORT_SECRET_REGEX.test(text)
    : text.length === UUID_LENGTH && text.search(UUID_REGEX) === 0

/** Masks what looks like a secret, whatever name stands in front of it. */
const redactByShape = (text: string, patterns?: readonly RegExp[]): string => {
  if (patterns === undefined && holdsNoShape(text)) {
    return text
  }
  // Keys go first: any rule below can match a piece of one (a digit group, an
  // email's local part) and leave the rest of it in the log.
  let result = maskPatterns(text, keySpans(text), patterns)
  // A rule is skipped when the text lacks what its every match contains.
  if (result.includes('://')) {
    result = maskSpans(
      result,
      spansOf(result, URL_AUTHORITY_REGEX, urlPasswordSpan)
    )
  }
  const emails = result.includes('@') ? emailSpans(result) : NOTHING
  if (emails.length > 0) {
    // An address can take one end of a number or a token that touches it, or
    // hide where one starts, so the text is read with the addresses and without.
    result = maskSpans(result, [
      ...emails,
      ...shapeSpans(result),
      ...spansUnder(shapeSpans(maskSpans(result, emails)), emails)
    ])
  } else {
    for (const spansIn of SHAPE_RULES) {
      result = maskSpans(result, spansIn(result))
    }
  }
  return result.includes('earer') || result.includes('asic')
    ? redactHttpCredentials(result)
    : result
}

const ESCAPES_REGEX = /(?:%[\da-f]{2})+/giu

/** `text` with its percent escapes decoded. One that is not valid stays as it is and hides no other. */
const decodeEscapes = (text: string): string =>
  text.replaceAll(ESCAPES_REGEX, escapes => {
    try {
      return decodeURIComponent(escapes)
    } catch {
      return escapes
    }
  })

/** Read as written too: beside an escape that is not valid, `%20` stands between two words. */
const isSensitiveQueryName = (
  name: string,
  keys?: readonly string[]
): boolean =>
  isSensitiveKey(decodeEscapes(name.replaceAll('+', ' ')), keys) ||
  isSensitiveKey(name, keys)

/**
 * `name=` after `?`, `&`, `;` or `#`, so a path parameter
 * (`/page;jsessionid=…`) and a fragment (`#access_token=…`) are read like a
 * query, or at the start of the text, as in form pairs
 * (`grant_type=…&client_secret=…`). The name is read in a lookahead and
 * matched again by reference, so the pattern never gives characters back.
 * JavaScriptCore takes quadratic time to do that in text outside Latin-1,
 * such as a long Thai word. The value is left out of the match: a harmless
 * value can hold a whole URL with its own query (`?next=/cb?token=…`), so the
 * scan goes on right after `=`.
 */
const QUERY_NAME_REGEX =
  /(?<mark>^|[?&;#])(?=(?<name>[^\s=&;#?"'<>]+))\k<name>=/gu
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
 * of its token. It can hold `&`, so it ends at the next `;`, `/` or `#`.
 */
const PATH_PARAMETER_VALUE_REGEX = /[^\s;/#"<>]*/uy
/** What starts a token of a text, or ends the path in it. */
const PATH_BOUND_REGEX = /[\s?#]/gu

/** Whether `mark` and `name` make a query name: a URL that starts the text, a hash route or a URL after a `;` does not. */
const isQueryName = (mark: string, name: string, isForm: boolean): boolean => {
  if (mark === '') {
    return isForm && !name.includes('/') && !name.includes(':')
  }
  return mark === '?' || mark === '&' || !name.includes('/')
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
  let readTo = 0
  let isPath = true
  /** Asked with rising positions only, so each part of the text is read once. */
  const isInPath = (index: number): boolean => {
    const bounds = matchesOf(text.slice(readTo, index), PATH_BOUND_REGEX)
    const [bound] = bounds.at(-1) ?? []
    isPath = bound === undefined ? isPath : bound !== '?' && bound !== '#'
    readTo = index
    return isPath
  }
  for (const { 0: match, groups, index } of matchesOf(text, QUERY_NAME_REGEX)) {
    const { mark = '', name = '' } = groups ?? {}
    // A match that starts before `maskedTo` lies inside a value already masked.
    if (
      index >= maskedTo &&
      isQueryName(mark, name, isForm) &&
      isSensitiveQueryName(name, keys)
    ) {
      const start = index + match.length
      const value =
        mark === ';' && isInPath(index)
          ? PATH_PARAMETER_VALUE_REGEX
          : QUERY_VALUE_REGEX
      value.lastIndex = start
      value.test(text)
      if (value.lastIndex > start) {
        maskedTo = value.lastIndex
        spans.push([start, maskedTo])
      }
    }
  }
  return spans
}

/**
 * Names are read last, so the rules before them still see a value as logged:
 * masking `authorization=Bearer` first would hide the token after it.
 */
export const redactString = (
  text: string,
  patterns?: readonly RegExp[],
  keys?: readonly string[]
): string => {
  const result = redactByShape(text, patterns)
  // Only text with an `=` and a character a name can follow holds a pair.
  return result.includes('=') && PAIR_SEPARATOR_REGEX.test(text)
    ? maskSpans(result, queryValueSpans(result, text.includes('&'), keys))
    : result
}

const redactText = (text: string, rules?: RedactRules): string =>
  redactString(text, rules?.patterns, rules?.keys)

const BLANK_REGEX = /[ \t]/u
const BLANKS_REGEX = /[ \t]*/uy
/** What a name in front of a `=` can hold: a path or a URL is not a name. */
const PAIR_NAME_REGEX = /[^\s=&;#?"'`<>(),{}/\\]/u
const PAIR_NAME_START_REGEX = /^$|[\s"'`(,;&?{]/u
/** The bare value of a name after one of these is left to the query rule. */
const QUERY_NAME_START_REGEX = /[;&?]/u
/** `==`, `===` and `=>` make no pair. */
const OPERATOR_END_REGEX = /[=>]/u
/**
 * `"name":"` in JSON that error text quotes, or `"name":` before a number. In
 * JSON inside a JSON string each quote has backslashes in front, as many before
 * the value as after the name.
 */
const ERROR_JSON_REGEX =
  /"(?=(?<name>[^"\\]+))\k<name>(?<slashes>\\*)"\s*:\s*(?:\k<slashes>"|(?=-?\d))/gu
const JSON_NUMBER_REGEX = /[-+.\dEe]+/uy
const OPENING_QUOTE_REGEX = /(?<slashes>\\*)(?<quote>["'])/uy
const BARE_VALUE_REGEX = /[^\s,;&"')}]*/uy
const BACKSLASH_REGEX = /\\/u
const QUOTE_REGEX = /["']/u
/** What stands after a quote that closes a string, not one that opens a value. */
const CLOSED_QUOTE_REGEX = /[\s,;:&)}\]<>"'\\]|\.(?:\s|$)|$/uy
/** A quote with the backslashes before it, but not an apostrophe in a word. Backslashes alone match too, so a run of them is read once. */
const QUOTE_MARK_REGEX = /\\+["']?|"|\B'|'\B|[\n\r]/gu
/** A bare value that holds no secret: a parameter of an SQL query or a literal. */
const PLACEHOLDER_REGEX =
  /^(?:\$\d{1,5}|:[a-z_]\w{0,62}|true|false|null|undefined|none|nil)$/iu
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

const jsonValueSpans = (
  text: string,
  keys?: readonly string[]
): readonly Span[] => {
  let maskedTo = 0
  return spansOf(text, ERROR_JSON_REGEX, match => {
    const { name = '', slashes = '' } = match.groups ?? {}
    if (match.index < maskedTo || !isSensitiveKey(name, keys)) {
      return
    }
    const start = match.index + match[0].length
    if (match[0].endsWith('"')) {
      maskedTo = quotedValueEnd(text, start, '"', slashes.length)
    } else {
      JSON_NUMBER_REGEX.lastIndex = start
      JSON_NUMBER_REGEX.test(text)
      maskedTo = JSON_NUMBER_REGEX.lastIndex
    }
    return maskedTo > start ? [start, maskedTo] : undefined
  })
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
    let match = QUOTE_MARK_REGEX.exec(text)
    while (match !== null && match.index < start) {
      const [mark] = match
      if (mark === '\n' || mark === '\r') {
        open.clear()
      } else if (!open.delete(mark)) {
        open.add(mark)
      }
      match = QUOTE_MARK_REGEX.exec(text)
    }
    countedTo = start
    return open.has(text.slice(start, end))
  }
}

/** Where a bare value that starts at `from` ends, or `from` when it holds no secret. */
const bareValueEnd = (
  text: string,
  from: number,
  spaced: boolean,
  isAsked: boolean
): number => {
  BARE_VALUE_REGEX.lastIndex = from
  BARE_VALUE_REGEX.test(text)
  let end = BARE_VALUE_REGEX.lastIndex
  // In JSON inside a string, the backslashes belong to the quote after them.
  if (QUOTE_REGEX.test(text.charAt(end))) {
    end = Math.max(from, runStart(text, end, BACKSLASH_REGEX))
  }
  const value = text.slice(from, end)
  // A parser writes `invalid token = expected ")"`, so a plain word with more
  // prose after it is not a value.
  PROSE_WORD_REGEX.lastIndex = end
  const isProse =
    spaced && !CREDENTIAL_REGEX.test(value) && PROSE_WORD_REGEX.test(text)
  return isProse || (!isAsked && PLACEHOLDER_REGEX.test(value)) ? from : end
}

/**
 * The value of each sensitive `name=value` or `name = value` whose name stands
 * after whitespace, a quote, one of `( { , ; & ?` or nothing. Spaces after
 * the `=` belong to a pair only when there are some before it: in
 * `password= port=5432` the password is empty. The name is read back from its
 * `=`: a stack trace rarely has one, and no name reaches past the `=` before
 * it, so this stays linear. The `json` values are masked whole, so a pair in
 * one is passed over: its value could end past the JSON value and hide the
 * fields after it.
 */
const pairValueSpans = (
  text: string,
  json: readonly Span[],
  keys?: readonly string[]
): Span[] => {
  const spans: Span[] = []
  const jsonValueAt = spanFinder(json)
  const closesQuote = closingQuoteCheck(text)
  let next = 0
  for (
    let equals = text.indexOf('=');
    equals !== -1;
    equals = text.indexOf('=', next)
  ) {
    const jsonValue = jsonValueAt(equals)
    next = jsonValue?.[1] ?? equals + 1
    const nameEnd = runStart(text, equals, BLANK_REGEX)
    const nameStart = runStart(text, nameEnd, PAIR_NAME_REGEX)
    const name = text.slice(nameStart, nameEnd)
    const before = text.charAt(nameStart - 1)
    if (
      jsonValue !== undefined ||
      name === '' ||
      !PAIR_NAME_START_REGEX.test(before) ||
      OPERATOR_END_REGEX.test(text.charAt(next)) ||
      !isSensitiveKey(name, keys)
    ) {
      continue
    }
    const spaced = nameEnd < equals
    let from = next
    if (spaced) {
      BLANKS_REGEX.lastIndex = from
      BLANKS_REGEX.test(text)
      from = BLANKS_REGEX.lastIndex
    }
    OPENING_QUOTE_REGEX.lastIndex = from
    const { quote, slashes = '' } = OPENING_QUOTE_REGEX.exec(text)?.groups ?? {}
    let end = from
    if (quote !== undefined) {
      const opensAt = from
      from = OPENING_QUOTE_REGEX.lastIndex
      end = closesQuote(opensAt, from)
        ? from
        : quotedValueEnd(text, from, quote, slashes.length)
    } else if (from > next || !QUERY_NAME_START_REGEX.test(before)) {
      // Asked before the value is read: one can run to the end of the text, and
      // reading it for every pair of a long query is quadratic.
      end = bareValueEnd(text, from, spaced, isListed(readKeyName(name), keys))
    }
    if (end > from) {
      spans.push([from, end])
      // A value cut at a quote can end in a name, as in `$secret=@{key="abc"}`.
      next = text.charAt(end - 1) === '=' ? end - 1 : end
    }
  }
  return spans
}

/** Those of `spans` that do not start in one of `outer`. */
const outsideOf = (outer: readonly Span[], spans: readonly Span[]): Span[] => {
  const outerAt = spanFinder(outer)
  return spans.filter(([start]) => outerAt(start) === undefined)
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
  const json = result.includes('"') ? jsonValueSpans(result, keys) : NOTHING
  return maskSpans(
    result,
    result.includes('=')
      ? [
          ...json,
          ...outsideOf(json, queryValueSpans(result, text.includes('&'), keys)),
          ...pairValueSpans(result, json, keys)
        ]
      : json
  )
}

/** Hex ids, or decimal ids up to 64 bits. */
const ID_REGEX = /^(?:[\da-f]{16}|[\da-f]{32}|\d{1,20})$/iu
const TRACEPARENT_REGEX = /^[\da-f]{2}-[\da-f]{32}-[\da-f]{16}-[\da-f]{2}$/iu
const WHOLE_IPV4_REGEX = new RegExp(`^${IPV4}$`, 'u')

/**
 * What the name shows to be no secret, whatever it looks like, so the built-in
 * value patterns skip it. A span id can be all digits that pass the card check,
 * and a masked id no longer links the line to its trace. The version Chrome
 * sends, `120.0.0.0`, reads as an address once it stands without its
 * `Chrome/`. The caller's own patterns still run.
 */
const isIdOrVersion = (name: KeyName, value: unknown): value is string =>
  typeof value === 'string' &&
  ((name.isTraceId && ID_REGEX.test(value)) ||
    (name.isTraceparent && TRACEPARENT_REGEX.test(value)) ||
    (name.isVersion && WHOLE_IPV4_REGEX.test(value)))

/**
 * The host cannot hold `[REDACTED]`: `[` opens an IPv6 literal. Userinfo would
 * percent-encode it, so one bracket-free token serves both.
 */
const URL_SAFE_REDACT = 'redacted'

const redactUrlText = (value: string, rules?: RedactRules): string =>
  redactText(value, rules).replaceAll(REDACTED_TEXT, URL_SAFE_REDACT)

const redactSearchParams = (
  params: URLSearchParams,
  rules?: RedactRules
): URLSearchParams =>
  new URLSearchParams(
    Array.from(params, ([key, value]) => [
      key,
      isSensitiveKey(key, rules?.keys)
        ? URL_SAFE_REDACT
        : redactText(value, rules)
    ])
  )

const PATH_REGEX = /^[^?#]*/u
// The lookahead takes a name whole. A client can send a long one without a
// value, and Bun before 1.4 needs quadratic time to give its end back.
const PATH_PARAMETER_REGEX = /;(?=(?<name>[^=;/]+))\k<name>=[^;/]+/gu

/**
 * `url` with the value of each sensitive `;name=value` parameter of its path
 * masked up to the next literal `;`. Read on the raw path: decoding first turns
 * an escaped delimiter in the value (`%23`, `%20`, `%26`) into one that ends it
 * early.
 */
const maskPathParameters = (url: string, keys?: readonly string[]): string =>
  url.replace(PATH_REGEX, path =>
    path.replaceAll(PATH_PARAMETER_REGEX, (parameter, name: string) =>
      isSensitiveQueryName(name, keys) ? `;${name}=${REDACTED_TEXT}` : parameter
    )
  )

const redactPathSegment = (raw: string, rules?: RedactRules): string => {
  const decoded = decodeEscapes(raw)
  const redacted = redactText(decoded, rules)
  if (redacted === decoded) {
    return raw
  }
  return decoded === raw ? redacted : encodeURIComponent(redacted)
}

const redactUrl = (href: string, rules?: RedactRules): string => {
  try {
    const url = new URL(href)
    url.username = redactUrlText(url.username, rules)
    if (url.password !== '') {
      url.password = URL_SAFE_REDACT
    }
    const hostname = redactUrlText(url.hostname, rules)
    // An IPv6 host keeps its brackets here, and the setter silently refuses
    // `[redacted]`, which is no address.
    url.hostname =
      hostname.startsWith('[') && hostname !== url.hostname
        ? URL_SAFE_REDACT
        : hostname
    const pathname = maskPathParameters(url.pathname, rules?.keys)
      .split('/')
      .map(segment => redactPathSegment(segment, rules))
      .join('/')
    // The path of a URL such as `mailto:` is opaque and has no working setter.
    const isOpaque = pathname !== url.pathname && !url.pathname.startsWith('/')
    url.pathname = pathname
    // Assigning `search` re-serializes the query, so do it only when a value
    // changed. The values are decoded here, so patterns never run against
    // percent-encoded text.
    const query = redactSearchParams(url.searchParams, rules).toString()
    if (query !== url.searchParams.toString()) {
      url.search = query
    }
    url.hash = redactText(url.hash, rules)
    return isOpaque
      ? `${url.protocol}${pathname}${url.search}${url.hash}`
      : url.href
  } catch {
    return redactUrlText(href, rules)
  }
}

/**
 * A URL the parser gives back as written: a lower-case scheme and host whose
 * last label is not a number, no default port, a path of characters it
 * neither escapes nor moves, without parameters, and a query of characters it
 * leaves alone.
 */
const PLAIN_URL_REGEX =
  /^https?:\/\/(?![a-z\d_.-]*xn--)(?:[a-z\d_-]+\.)*[a-z][a-z\d_-]*(?::(?!(?:80|443)\/)[1-9]\d{0,3}|:[1-5]\d{4})?\/(?!(?:[\w.~!$&'()*+,=:/-]*\/)?\.\.?(?:[/?]|$))[\w.~!$&'()*+,=:/-]*(?:\?[\w.~=&-]+)?$/u

const IPV4_HOST_REGEX = new RegExp(
  String.raw`^(?<scheme>https?:\/\/)${IPV4}(?=[:/])`,
  'u'
)

/**
 * Most request URLs are plain once the address of the server is masked, so each
 * part is checked as text and the URL is parsed only when one of them would
 * change. A server can hand over a request line it did not normalize, so only a
 * URL that parsing leaves as written takes this path.
 */
const redactRequestUrl = (given: string, rules?: RedactRules): string => {
  const href = given.replace(IPV4_HOST_REGEX, `$<scheme>${URL_SAFE_REDACT}`)
  if (!PLAIN_URL_REGEX.test(href)) {
    return redactUrl(given, rules)
  }
  const isKept = (part: string): boolean => redactText(part, rules) === part
  const [address = '', query = ''] = href.split('?')
  const [host = '', ...path] = address.split('/').slice(2)
  const isUnchanged =
    [host.split(':')[0] ?? '', ...path].every(isKept) &&
    query.split('&').every(pair => {
      const [name = '', ...value] = pair.split('=')
      return !isSensitiveKey(name, rules?.keys) && isKept(value.join('='))
    })
  return isUnchanged ? href : redactUrl(given, rules)
}

const QUERY_REGEX = /\?[^#]*/u
// Starts at a separator: from every character of a long query without a value,
// a search for one takes quadratic time.
const QUERY_PAIR_REGEX =
  /(?<separator>[?&])(?=(?<name>[^?&=]*))\k<name>=[^&]*/gu

/**
 * A URL without an address. The value of a query pair runs to the next `&`, as
 * the parser reads it. A path that holds a parameter is redacted apart from the
 * rest, so the masked parameter value cannot run on into it.
 */
const redactRelativeUrl = (value: string, rules?: RedactRules): string => {
  const url = maskPathParameters(value, rules?.keys).replace(
    QUERY_REGEX,
    query =>
      query.replaceAll(
        QUERY_PAIR_REGEX,
        (pair, separator: string, name: string) =>
          isSensitiveQueryName(name, rules?.keys)
            ? `${separator}${name}=${URL_SAFE_REDACT}`
            : pair
      )
  )
  const [path = ''] = PATH_REGEX.exec(url) ?? []
  return path.includes(';')
    ? `${redactUrlText(path, rules)}${redactUrlText(url.slice(path.length), rules)}`
    : redactUrlText(url, rules)
}

const URL_VALUED_HEADERS: ReadonlySet<string> = new Set([
  'content-location',
  'location',
  'referer'
])

const redactHeaderValue = (
  name: string,
  value: string,
  rules?: RedactRules
): string => {
  if (isSensitiveKey(name, rules?.keys)) {
    return REDACTED_TEXT
  }
  if (isIdOrVersion(readKeyName(name), value)) {
    return maskPatterns(value, [], rules?.patterns)
  }
  if (!URL_VALUED_HEADERS.has(name.toLowerCase())) {
    return redactText(value, rules)
  }
  if (!URL.canParse(value)) {
    return redactRelativeUrl(value, rules)
  }
  const redacted = redactUrl(value, rules)
  // Keep the client's spelling when nothing was masked: serializing a URL
  // alone adds a trailing slash, and a changed header clones the request.
  return redacted === new URL(value).href ? value : redacted
}

const redactHeaders = (headers: Headers, rules?: RedactRules): Headers => {
  const result = new Headers()
  for (const [name, value] of headers) {
    result.append(name, redactHeaderValue(name, value, rules))
  }
  return result
}

const holdsNoSecret = (value: unknown): boolean =>
  value === null || value === undefined || typeof value === 'boolean'

const isAccessor = (record: object, key: string): boolean => {
  try {
    return Object.getOwnPropertyDescriptor(record, key)?.get !== undefined
  } catch {
    return true
  }
}

const UNREADABLE = Symbol('unreadable')

const readToJson = (value: object): unknown =>
  readKey(value, 'toJSON', UNREADABLE)

const callToJson = (value: object): unknown =>
  readOrUnserializable(() => (value as { toJSON: () => unknown }).toJSON())

const MAX_LISTED_ITEMS = 1024

/**
 * Whether `value` is a typed array that JSON writes as numbers. A field of its
 * own would come after its items. Bun 1.3 takes half a second to list those of
 * a megabyte, so a long one is not searched.
 */
const holdsOnlyBytes = (value: object): boolean => {
  if (!ArrayBuffer.isView(value)) {
    return false
  }
  const toJSON = readToJson(value)
  if (toJSON !== undefined) {
    return toJSON === Buffer.prototype.toJSON
  }
  if ((value as Uint8Array).length > MAX_LISTED_ITEMS) {
    return true
  }
  const last = Object.keys(value).at(-1)
  return last === undefined || String(Number(last)) === last
}

/** Longer than any log string; a Proxy can claim any length at all. */
const MAX_INDEXED_TEXT = 65_536

/**
 * The text in a String box, which the key walk would see as one record per
 * character, so no pattern would match while JSON writes the whole text.
 * Every String box has a fixed, hidden `length`; a class instance has none, so
 * a tagged object is never probed or its tag read. A Number or Boolean box is
 * walked as a record and JSON writes its value.
 */
const unboxString = (value: object): string | undefined => {
  const {
    configurable,
    enumerable,
    value: length,
    writable
  } = Object.getOwnPropertyDescriptor(value, 'length') ?? { writable: true }
  if (configurable || enumerable || writable || !Number.isSafeInteger(length)) {
    return undefined
  }
  try {
    return String.prototype.valueOf.call(value)
  } catch {
    // A Proxy has no slot, yet its indices still spell out the text. Empty, it
    // holds nothing to mask, and stays a record.
    if (length > MAX_INDEXED_TEXT) {
      return UNSERIALIZABLE_TEXT
    }
    const chars = Object.entries(value)
    const isText =
      length > 0 &&
      chars.length === length &&
      chars.every(
        ([key, char], index) =>
          key === String(index) && typeof char === 'string' && char.length === 1
      )
    return isText ? chars.map(([, char]) => char as string).join('') : undefined
  }
}

/**
 * What a record on the walk is: the data of a log line, its context, or the
 * error on it. `normalizeLoggedError` turns a thrown value into plain records,
 * so only their place on the line tells their text from a context value.
 */
type Place = 'context' | 'error' | 'line'

const CONTEXT_ERROR_KEYS: ReadonlySet<string> = new Set(['err', 'error'])
/**
 * `errors` is what an AggregateError holds, and `value` a thrown value that is
 * not an error, written out. `fix` is left out: it is advice, and can show how
 * to write a pair.
 */
const ERROR_TEXT_KEYS: ReadonlySet<string> = new Set([
  'cause',
  'detail',
  'errors',
  'internal',
  'message',
  'stack',
  'value',
  'why'
])

/** What a sink reads of an error besides its name, message, stack and own fields. */
const SINK_ERROR_KEYS = [
  'cause',
  'code',
  'errors',
  'fix',
  'internal',
  'link',
  'status',
  'why'
]

/** Whether a line has an error, thrown or in the context of a log call. One that cannot be read counts as an error. */
const carriesError = (line: Record<string, unknown>): boolean => {
  try {
    const { context, error } = line
    const fields = (context ?? {}) as Record<string, unknown>
    return (
      !(
        holdsNoSecret(error) &&
        holdsNoSecret(fields.error) &&
        holdsNoSecret(fields.err)
      ) || Object.values(fields).some(value => value instanceof Error)
    )
  } catch {
    return true
  }
}

const placeOfField = (
  place: Place | undefined,
  record: Record<string, unknown>,
  key: string
): Place | undefined => {
  if (place === 'line' && key === 'context') {
    return 'context'
  }
  const isErrorText =
    (place === 'context' && CONTEXT_ERROR_KEYS.has(key)) ||
    (place === 'error' && ERROR_TEXT_KEYS.has(key)) ||
    (place === 'line' &&
      (key === 'error' ||
        // The message of a line with an error quotes that error, after a label
        // or in another form.
        (key === 'message' && carriesError(record))))
  return isErrorText ? 'error' : undefined
}

const MAX_DEPTH = 64
/** Containers open on the walk. `redact` is synchronous, so one counter serves nested calls too. */
let depth = 0

const FRAMES_START = '\n    at '
const NAME_END = ': '
/** A message such as `=abc` can be the value of the name before it. */
const PAIR_VALUE_REGEX = /^\s*=/u
/** Frames with nothing to mask. */
const cleanFrames = new Set<string>()
const MAX_CLEAN_FRAMES = 256
const MAX_CLEAN_LENGTH = 8192
const PAIR_MARK_REGEX = /[="]/u

/**
 * The frames of a stack trace are the same for every error from one place in
 * the code, and longer than the rest of its record, so clean ones are read
 * once. Without a pair in them they are clean whatever the `redactKeys` are,
 * but not whatever the patterns of the caller are.
 */
const redactFrames = (frames: string, rules?: RedactRules): string => {
  if (rules?.patterns !== undefined) {
    return redactErrorText(frames, rules)
  }
  if (cleanFrames.has(frames)) {
    return frames
  }
  const redacted = redactErrorText(frames, rules)
  if (
    frames.length <= MAX_CLEAN_LENGTH &&
    redacted === frames &&
    !PAIR_MARK_REGEX.test(frames)
  ) {
    if (cleanFrames.size >= MAX_CLEAN_FRAMES) {
      cleanFrames.clear()
    }
    cleanFrames.add(copyText(frames))
  }
  return redacted
}

/** Whether JSON has a text or a number for `value`, though the walk keeps it an object. */
const isWrittenAsText = (value: object): boolean =>
  value instanceof URL || unboxPrimitive(value) !== undefined

/** The data of a line and its context. A flat one, the most common, has no other object. */
const MAX_UNCHECKED_OBJECTS = 2

/** One `redact` call: what is open on the way down, and the error messages read so far. */
class Walk {
  /** Made for the first object past `MAX_UNCHECKED_OBJECTS`: most lines have none. */
  #budget: LineBudget | undefined
  #objects = 0
  /** The length of the texts read before there is a budget. */
  #uncounted = 0
  /** Made for the first error text: most lines have none. */
  #messages: Map<string, string> | undefined
  readonly #open: object[] = []
  readonly #rules: RedactRules | undefined

  constructor(rules?: RedactRules) {
    this.#rules = rules
  }

  value(value: unknown, place?: Place): unknown {
    if (typeof value === 'string') {
      return place === 'error'
        ? this.#errorText(value)
        : redactText(value, this.#rules)
    }
    if (
      value === null ||
      (typeof value !== 'object' &&
        // JSON calls the `toJSON` of a function too.
        (typeof value !== 'function' ||
          typeof readToJson(value) !== 'function'))
    ) {
      return value
    }
    // A revoked Proxy, or one whose traps throw, fails the first type check.
    try {
      return value instanceof Date ? value : this.#object(value, place)
    } catch {
      return UNSERIALIZABLE_TEXT
    }
  }

  /**
   * A stack is read as its name, its message and its frames, so its message
   * reads as it does on its own. A line of the message can read like a frame,
   * so the frames begin where `message` ends. A private key, or a match of a
   * pattern of the caller, can run from one part into the next, so then the
   * stack is read as one text.
   */
  #stack(stack: unknown, message: unknown): unknown {
    if (
      typeof stack !== 'string' ||
      typeof message !== 'string' ||
      stack.includes(PEM_BEGIN) ||
      PAIR_VALUE_REGEX.test(message)
    ) {
      return this.value(stack, 'error')
    }
    const nameEnd = stack.indexOf(NAME_END)
    const messageAt =
      nameEnd !== -1 && stack.startsWith(message, nameEnd + NAME_END.length)
        ? nameEnd + NAME_END.length
        : 0
    const framesAt = messageAt + message.length
    const isAcross = ([start, end]: Span): boolean =>
      [messageAt, framesAt].some(edge => start < edge && edge < end)
    if (
      !stack.startsWith(message, messageAt) ||
      !stack.startsWith(FRAMES_START, framesAt) ||
      this.#rules?.patterns?.some(pattern =>
        patternSpans(stack, pattern).some(isAcross)
      )
    ) {
      return this.#errorText(stack)
    }
    const name = stack.slice(0, messageAt)
    const frames = stack.slice(framesAt)
    const redactedName = redactFrames(name, this.#rules)
    const redacted = this.#errorText(message)
    const redactedFrames = redactFrames(frames, this.#rules)
    return redactedName === name &&
      redacted === message &&
      redactedFrames === frames
      ? stack
      : `${redactedName}${redacted}${redactedFrames}`
  }

  /** The message of an error is also in its stack, and often on the line, so it is read once. */
  #errorText(text: string): string {
    this.#messages ??= new Map()
    let redacted = this.#messages.get(text)
    if (redacted === undefined) {
      redacted = redactErrorText(text, this.#rules)
      this.#messages.set(text, redacted)
    }
    return redacted
  }

  #object(value: object, place?: Place): unknown {
    if (this.#open.includes(value)) {
      return CIRCULAR_TEXT
    }
    if (depth >= MAX_DEPTH) {
      return DEPTH_TEXT
    }
    this.#objects += 1
    if (this.#objects > MAX_UNCHECKED_OBJECTS) {
      this.#budget ??= new LineBudget(
        FREE_LENGTH - MAX_UNCHECKED_OBJECTS - this.#uncounted
      )
    }
    if (this.#budget?.claim(value) === false && !isWrittenAsText(value)) {
      return REPEATED_TEXT
    }
    this.#open.push(value)
    depth += 1
    try {
      return this.#contents(value, place)
    } finally {
      depth -= 1
      this.#open.pop()
    }
  }

  /** `value` when it is of a class whose contents show only through iteration or `toJSON()`, so a key walk would return it unchanged. */
  #collection(value: object): unknown {
    if (value instanceof Headers) {
      return redactHeaders(value, this.#rules)
    }
    if (value instanceof URLSearchParams) {
      return redactSearchParams(value, this.#rules)
    }
    if (value instanceof URL) {
      return new URL(redactUrl(value.href, this.#rules))
    }
    if (value instanceof Map) {
      return new Map(
        Array.from(value, ([key, entry]) => {
          const redacted = this.#field(key, entry)
          this.#budget?.spend(redacted, String(key))
          return [key, redacted]
        })
      )
    }
    if (value instanceof Set) {
      return new Set(
        Array.from(value, item => {
          const redacted = this.value(item)
          this.#budget?.spend(redacted)
          return redacted
        })
      )
    }
    if (value instanceof Error) {
      return this.#error(value)
    }
    return holdsOnlyBytes(value) ? value : undefined
  }

  #contents(value: object, place?: Place): unknown {
    const prototype: unknown = Object.getPrototypeOf(value)
    const isPlain =
      prototype === Object.prototype || prototype === Array.prototype
    const collection = isPlain ? undefined : this.#collection(value)
    if (collection !== undefined) {
      return collection
    }
    const toJSON = readToJson(value)
    if (toJSON === UNREADABLE) {
      return UNSERIALIZABLE_TEXT
    }
    let keys: string[] | undefined
    if (typeof toJSON === 'function') {
      const plain = callToJson(value)
      if (plain !== value) {
        // An id is written as text, and each time.
        if (typeof plain !== 'object' || plain === null) {
          this.#budget?.forget(value)
        }
        return this.value(plain, place)
      }
      // A copy that kept it would write the original.
      keys = Object.keys(value).filter(key => key !== 'toJSON')
    }
    return Array.isArray(value)
      ? this.#array(value, place)
      : this.#record(value as Record<string, unknown>, place, keys)
  }

  #array(list: unknown[], place?: Place): unknown[] {
    let isChanged = false
    const walked = Array.from(list, item => {
      const redacted = this.value(item, place)
      this.#budget?.spend(redacted)
      isChanged ||= redacted !== item
      return redacted
    })
    return isChanged ? walked : list
  }

  /** `message` is that of the error whose stack `value` is. */
  #field(
    key: unknown,
    value: unknown,
    place?: Place,
    message?: unknown
  ): unknown {
    if (typeof key === 'string') {
      const name = readKeyName(key)
      // A flag such as `hasPassword: true` keeps its type, so a boolean column
      // in a log backend stays a boolean. A name listed in `redactKeys` is
      // masked whatever it holds: the caller asked for that field by name.
      if (
        (name.isSensitive && !holdsNoSecret(value)) ||
        isListed(name, this.#rules?.keys)
      ) {
        return REDACTED_TEXT
      }
      if (isIdOrVersion(name, value)) {
        return maskPatterns(value, [], this.#rules?.patterns)
      }
    }
    return message === undefined
      ? this.value(value, place)
      : this.#stack(value, message)
  }

  #record(
    record: Record<string, unknown>,
    place?: Place,
    keys = Object.keys(record)
  ): unknown {
    const boxed = unboxString(record)
    if (boxed !== undefined) {
      return this.value(boxed, place)
    }
    let isChanged = false
    const copy: Record<string, unknown> = {}
    for (const key of keys) {
      const value = readKey(record, key, UNREADABLE)
      const redacted =
        value === UNREADABLE
          ? UNSERIALIZABLE_TEXT
          : this.#member(record, key, value, place)
      if (this.#budget) {
        this.#budget.spend(redacted, key)
      } else if (typeof redacted === 'string') {
        this.#uncounted += redacted.length
      }
      isChanged ||= redacted !== value
      defineField(copy, key, redacted)
    }
    return isChanged ? copy : record
  }

  /**
   * A record is returned uncopied when nothing in it changes, so a sink reads a
   * getter again: one that gave `null` here could give a secret then.
   */
  #member(
    record: Record<string, unknown>,
    key: string,
    value: unknown,
    place?: Place
  ): unknown {
    return holdsNoSecret(value) &&
      readKeyName(key).isSensitive &&
      isAccessor(record, key)
      ? REDACTED_TEXT
      : this.#field(
          key,
          value,
          placeOfField(place, record, key),
          place === 'error' && key === 'stack'
            ? readKey(record, 'message')
            : undefined
        )
  }

  #error(original: Error): Error {
    const copy = Object.create(
      Object.getPrototypeOf(original) as object
    ) as Error
    // Defined, not assigned: `DOMException` and getter-only subclasses have
    // accessor `name`/`message` on the prototype, and assigning through
    // them throws in strict mode. Native errors keep all three non-enumerable.
    const define = (key: string, value: unknown, enumerable = false): void => {
      Object.defineProperty(copy, key, {
        configurable: true,
        enumerable,
        value,
        writable: true
      })
    }
    // Libraries set `message` to an object; sinks expect text. A `toJSON` the
    // walk leaves in place, as on a Date, writes new text.
    const toText = (walked: unknown): string =>
      typeof walked === 'string'
        ? walked
        : redactText(stringifyForLog(walked), this.#rules)
    // Each read once, on the original: a getter may throw, or return something
    // else next time, and the copy has no internal state for one to read.
    const message = readKey(original, 'message')
    const name = readKey(original, 'name')
    const isReadable = canReadStack({ message, name })
    const stack = isReadable ? readKey(original, 'stack') : undefined
    define('message', toText(this.value(message, 'error')))
    define('name', name === undefined ? name : toText(this.value(name)))
    define(
      'stack',
      stack === undefined ? stack : toText(this.#stack(stack, message))
    )
    const isDefined = new Set(['message', 'name', 'stack'])
    // The copy keeps the class, so JSON would call the class's own method.
    if (typeof readToJson(original) === 'function') {
      isDefined.add('toJSON')
      const plain = callToJson(original)
      const redacted = plain === original ? copy : this.value(plain, 'error')
      define('toJSON', () => redacted)
    }
    // A getter of the class is not an own field, and would run on the copy.
    const inherited = SINK_ERROR_KEYS.filter(
      key => readOrUnserializable(() => key in original) === true
    )
    const own = namesOf(
      original,
      isReadable ? Object.getOwnPropertyNames : Object.keys
    )
    for (const key of new Set([...own, ...inherited])) {
      if (!isDefined.has(key)) {
        const place = ERROR_TEXT_KEYS.has(key) ? 'error' : undefined
        const redacted = this.#field(key, readKey(original, key), place)
        this.#budget?.spend(redacted, key)
        define(key, redacted, isEnumerable(original, key))
      }
    }
    return copy
  }
}

/** A Proxy's `ownKeys` trap can throw; the fields read so far are kept. */
const namesOf = (
  value: object,
  list: (value: object) => string[]
): string[] => {
  try {
    return list(value)
  } catch {
    return []
  }
}

const isEnumerable = (value: object, key: string): boolean => {
  try {
    return Object.prototype.propertyIsEnumerable.call(value, key)
  } catch {
    return false
  }
}

/** `value` is the data of one log line; the text of its error is read closer. */
export const redact = <T>(value: T, rules?: RedactRules): T =>
  new Walk(rules).value(value, 'line') as T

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
  const job = jobPath(request)
  const redactedJob =
    job === undefined
      ? undefined
      : redactText(maskPathParameters(job, rules?.keys), rules)
  const copy = {
    get headers() {
      headers ??= redactHeaders(request.headers, rules)
      return headers
    },
    method: redactText(request.method, rules),
    url:
      redactedJob === undefined
        ? redactRequestUrl(request.url, rules)
        : jobUrl(redactedJob)
  }
  return redactedJob === undefined ? copy : markJobCopy(copy, redactedJob)
}
