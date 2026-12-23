import {
  createAdapterTransport,
  createQueueReporter,
  defaultBody,
  envString,
  errorStatus,
  getPath,
  idValue,
  isPlainObject,
  recordService,
  transportError,
  tryParseUrl,
  USER_ID_PATH
} from './adapters/shared'
import type {
  AdapterTransport,
  BatchTransportOptions,
  LogEntry
} from './adapters/shared'
import { traceIds } from './adapters/trace-ids'
import { stringifyForLog } from './utils/json'

const DEFAULT_SITE = 'datadoghq.com'
const DEFAULT_SOURCE = 'logixlysia'

/** Datadog's documented limit on logs per request. */
const MAX_ENTRIES_PER_REQUEST = 1000
/** Datadog accepts a larger log with a 2xx, then truncates or drops it. */
const MAX_LOG_BYTES = 1_000_000
const TRIMMED_FIELDS_KEY = 'logixlysiaTrimmedFields'
const TRUNCATED_MARK = '…[truncated]'
/** Fields Datadog reads to place the log, removed only when one is huge. */
const KEPT_FIELDS = new Set([
  'ddsource',
  'ddtags',
  'hostname',
  'http',
  'message',
  'service',
  'span_id',
  'status',
  'timestamp',
  'trace_id'
])
const CLIENT_ERROR_MIN = 400
const SERVER_ERROR_MIN = 500
const isClientError = (status: number | undefined): boolean =>
  status !== undefined &&
  status >= CLIENT_ERROR_MIN &&
  status < SERVER_ERROR_MIN

const encoder = new TextEncoder()
// One UTF-16 unit is at most 3 UTF-8 bytes, so a short text needs no encoding.
const fitsLimit = (text: string): boolean =>
  text.length * 3 <= MAX_LOG_BYTES ||
  encoder.encode(text).length <= MAX_LOG_BYTES

const byteLength = (text: string): number => encoder.encode(text).length

/** All kept fields at this size still leave room for the message. */
const MAX_KEPT_FIELD_BYTES = 50_000
const MAX_LISTED_NAME_LENGTH = 200

const endsInHighSurrogate = (text: string): boolean => {
  const last = text.codePointAt(text.length - 1) ?? 0
  return last >= 0xd8_00 && last <= 0xdb_ff
}

const cutTo = (text: string, length: number): string => {
  const cut = text.slice(0, length)
  return endsInHighSurrogate(cut) ? cut.slice(0, -1) : cut
}

const MAX_LISTED_FIELDS = 50
const listed = (paths: string[]): string[] =>
  paths.length > MAX_LISTED_FIELDS
    ? [
        ...paths.slice(0, MAX_LISTED_FIELDS),
        `... and ${paths.length - MAX_LISTED_FIELDS} more`
      ]
    : paths
const LIST_BYTES = byteLength(
  `,"${TRIMMED_FIELDS_KEY}":["... and 1000000000 more"]`
)

interface TrimCandidate {
  key: string
  owner: Record<string, unknown>
  path: string
  size: number
}

// An Error or a class instance is kept whole: copying its own fields would
// lose its name and message.
const isRecord = (value: unknown): value is Record<string, unknown> => {
  if (!isPlainObject(value)) {
    return false
  }
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

// Copies each record-valued field so a removal never reaches entry.meta.
const trimCandidates = (event: Record<string, unknown>): TrimCandidate[] => {
  const candidates: TrimCandidate[] = []
  const add = (
    owner: Record<string, unknown>,
    key: string,
    path: string,
    value = owner[key]
  ) => {
    candidates.push({
      key,
      owner,
      path:
        path.length > MAX_LISTED_NAME_LENGTH
          ? `${cutTo(path, MAX_LISTED_NAME_LENGTH)}…`
          : path,
      // The key, its colon, the value and one comma.
      size:
        byteLength(JSON.stringify(key)) + 2 + byteLength(stringifyForLog(value))
    })
  }
  for (const [key, value] of Object.entries(event)) {
    if (
      key === 'message' ||
      (KEPT_FIELDS.has(key) &&
        byteLength(stringifyForLog(value)) <= MAX_KEPT_FIELD_BYTES)
    ) {
      continue
    }
    if (isRecord(value)) {
      const copy = { ...value }
      // A plain assignment to `__proto__` would hit the prototype setter.
      Object.defineProperty(event, key, {
        configurable: true,
        enumerable: true,
        value: copy,
        writable: true
      })
      // Its name can be what is large, and stays after its last child goes.
      add(event, key, key, {})
      for (const child of Object.keys(copy)) {
        add(copy, child, `${key}.${child}`)
      }
    } else {
      add(event, key, key)
    }
  }
  return candidates.toSorted((a, b) => b.size - a.size)
}

/**
 * Serializes an event, removing its largest fields and then cutting its
 * message until the JSON is at most MAX_LOG_BYTES. `trimmed` counts what was
 * left out; `size` is the untrimmed byte size.
 */
const fitToLimit = (
  event: Record<string, unknown>
): { size: number; text: string; trimmed: number } => {
  let text = stringifyForLog(event)
  if (fitsLimit(text)) {
    return { size: 0, text, trimmed: 0 }
  }
  const size = byteLength(text)
  const removed: string[] = []
  const fits = (): boolean => {
    text = stringifyForLog({ ...event, [TRIMMED_FIELDS_KEY]: listed(removed) })
    return fitsLimit(text)
  }
  // Serializing after each removal is quadratic in the number of fields, so
  // the count comes from the measured sizes and is checked once; a short
  // estimate doubles it, keeping the serializations logarithmic.
  const candidates = trimCandidates(event)
  // An object left empty keeps one comma fewer than its fields counted.
  let estimate = size + LIST_BYTES + Object.keys(event).length
  let count = 0
  while (count < candidates.length && estimate > MAX_LOG_BYTES) {
    const { path, size: saved } = candidates[count] as TrimCandidate
    estimate -= saved
    if (count < MAX_LISTED_FIELDS) {
      estimate += byteLength(JSON.stringify(path)) + 1
    }
    count += 1
  }
  while (removed.length < candidates.length) {
    for (const { key, owner, path } of candidates.slice(
      removed.length,
      count
    )) {
      Reflect.deleteProperty(owner, key)
      removed.push(path)
    }
    if (fits()) {
      return { size, text, trimmed: removed.length }
    }
    count = Math.min(candidates.length, count * 2)
  }
  let message = typeof event.message === 'string' ? event.message : ''
  removed.push('message')
  for (let round = 0; round < 4 && message !== ''; round += 1) {
    const over = byteLength(text)
    message = cutTo(
      message,
      Math.max(0, Math.floor((message.length * MAX_LOG_BYTES) / over) - 64)
    )
    event.message = `${message}${TRUNCATED_MARK}`
    if (fits()) {
      break
    }
  }
  return { size, text, trimmed: removed.length }
}

// A shape check rather than a list of sites, so a new Datadog region works
// without a release. No site starts with the web app or intake label.
const SITE_HOSTNAME =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/iu
const NOT_A_SITE_PREFIX = /^(?:app|http-intake\.logs)\./iu

const isSite = (value: string): boolean =>
  SITE_HOSTNAME.test(value) && !NOT_A_SITE_PREFIX.test(value)

// Only a value that passes isSite is quoted back, so the message never
// carries the credentials, path or query a pasted URL can hold.
const guessSite = (value: string): string | undefined => {
  const trimmed = value.trim()
  const host = tryParseUrl(
    trimmed.includes('://') ? trimmed : `https://${trimmed}`
  )?.hostname.replace(NOT_A_SITE_PREFIX, '')
  return host && isSite(host) ? host : undefined
}

const checkSite = (site: string): string => {
  if (isSite(site)) {
    return site
  }
  const guess = guessSite(site)
  const hint = guess ? ` Did you mean '${guess}'?` : ''
  throw transportError(
    'Datadog',
    `site (DD_SITE) must be a Datadog site hostname without a scheme, a path, a port or an 'app.' prefix, such as 'datadoghq.com' or 'datadoghq.eu'.${hint}`
  )
}

const GIT_COMMIT_TAG = 'git.commit.sha'
const GIT_REPOSITORY_TAG = 'git.repository_url'
const DEPLOYMENT_COMMIT_PATH = 'context.deployment.commit'
const VERCEL_GIT_HOSTS: Record<string, string> = {
  bitbucket: 'https://bitbucket.org',
  github: 'https://github.com',
  gitlab: 'https://gitlab.com'
}
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//iu
const PATH_START = /[/?#]/u
const TAG_SEPARATOR = /[\s,]/u
const TAG_SEPARATORS = /[\s,]+/u
// The user of an SSH remote, not a secret.
const SSH_USER = 'git'

const tagKey = (tag: string): string => {
  const colon = tag.indexOf(':')
  return colon === -1 ? tag : tag.slice(0, colon)
}

// A value with a separator in it would add tags of its own.
const isTagValue = (value: unknown): value is string =>
  typeof value === 'string' && value !== '' && !TAG_SEPARATOR.test(value)

// Cut at the last `@` before the path, as a password can hold a raw `@`.
// Undefined when no more than a scheme is left.
const withoutUserinfo = (url: string): string | undefined => {
  const scheme = URL_SCHEME.exec(url)?.[0] ?? ''
  const rest = url.slice(scheme.length)
  const pathStart = rest.search(PATH_START)
  const at = rest.lastIndexOf('@', pathStart === -1 ? undefined : pathStart)
  const kept =
    at === -1 || rest.slice(0, at) === SSH_USER ? rest : rest.slice(at + 1)
  return kept === '' ? undefined : `${scheme}${kept}`
}

const platformRepositoryUrl = (): string | undefined => {
  const githubServer = envString('GITHUB_SERVER_URL')
  const githubRepository = envString('GITHUB_REPOSITORY')
  if (githubServer && githubRepository) {
    return `${githubServer}/${githubRepository}`
  }
  const vercelHost = VERCEL_GIT_HOSTS[envString('VERCEL_GIT_PROVIDER') ?? '']
  const owner = envString('VERCEL_GIT_REPO_OWNER')
  const slug = envString('VERCEL_GIT_REPO_SLUG')
  return vercelHost && owner && slug
    ? `${vercelHost}/${owner}/${slug}`
    : undefined
}

const renderTags = (
  tags: Record<string, string> = {}
): { ddtags: string; hasCommit: boolean } => {
  // Keyed by tag key so each later source wins per key and keeps the
  // first source's position.
  const merged = new Map<string, string>()
  for (const piece of (envString('DD_TAGS') ?? '').split(TAG_SEPARATORS)) {
    if (piece) {
      merged.set(tagKey(piece), piece)
    }
  }
  const env = envString('DD_ENV')
  if (env) {
    merged.set('env', `env:${env}`)
  }
  const version = envString('DD_VERSION')
  if (version) {
    merged.set('version', `version:${version}`)
  }
  const commit = envString('DD_GIT_COMMIT_SHA')
  if (commit) {
    merged.set(GIT_COMMIT_TAG, `${GIT_COMMIT_TAG}:${commit}`)
  }
  // A guess from the platform yields to a repository named in DD_TAGS.
  const repository =
    envString('DD_GIT_REPOSITORY_URL') ??
    (merged.has(GIT_REPOSITORY_TAG) ? undefined : platformRepositoryUrl())
  if (repository) {
    merged.set(GIT_REPOSITORY_TAG, `${GIT_REPOSITORY_TAG}:${repository}`)
  }
  for (const [key, value] of Object.entries(tags)) {
    merged.set(key, `${key}:${value}`)
  }
  // Checked once every source is merged, so a hand-written tag is covered.
  const sentCommit = merged
    .get(GIT_COMMIT_TAG)
    ?.slice(GIT_COMMIT_TAG.length + 1)
  if (sentCommit !== undefined && !isTagValue(sentCommit)) {
    merged.delete(GIT_COMMIT_TAG)
  }
  const sentUrl = merged
    .get(GIT_REPOSITORY_TAG)
    ?.slice(GIT_REPOSITORY_TAG.length + 1)
  // A clone URL can hold a token, and ddtags go out on every log.
  const cleanUrl = isTagValue(sentUrl) ? withoutUserinfo(sentUrl) : undefined
  if (cleanUrl) {
    merged.set(GIT_REPOSITORY_TAG, `${GIT_REPOSITORY_TAG}:${cleanUrl}`)
  } else {
    merged.delete(GIT_REPOSITORY_TAG)
  }
  return {
    ddtags: [...merged.values()].join(','),
    hasCommit: merged.has(GIT_COMMIT_TAG)
  }
}

export interface DatadogTransportOptions extends BatchTransportOptions {
  /**
   * Datadog API key, sent as the `DD-API-KEY` header.
   * Falls back to the `DD_API_KEY` environment variable.
   */
  apiKey?: string
  /**
   * Hostname reported with each log.
   * Falls back to `DD_HOSTNAME`; omitted when unset.
   */
  hostname?: string
  /**
   * `service` facet on each log.
   * Falls back to `DD_SERVICE`, then the record's `service` (the plugin's
   * `service` option), then `'logixlysia'`.
   */
  service?: string
  /**
   * Datadog site: `datadoghq.com` (US1), `datadoghq.eu` (EU),
   * `us3.datadoghq.com`, `us5.datadoghq.com`, `ap1.datadoghq.com`, …
   * Falls back to `DD_SITE`. Only the hostname: a URL, a path, a port or the
   * `app.` web host throws when the transport is created.
   * @default 'datadoghq.com'
   */
  site?: string
  /** `ddsource` facet on each log. @default 'logixlysia' */
  source?: string
  /**
   * Tags rendered into `ddtags` as `key:value,key2:value2`.
   * Merged over the tags from `DD_TAGS` (comma or space separated), `DD_ENV`
   * (as `env`), `DD_VERSION` (as `version`), `DD_GIT_COMMIT_SHA` (as
   * `git.commit.sha`) and `DD_GIT_REPOSITORY_URL` (as `git.repository_url`);
   * this option wins per key. When none of `DD_GIT_COMMIT_SHA`, `DD_TAGS`
   * and this option gives a `git.commit.sha`, a record's
   * `context.deployment.commit` is sent as `git.commit.sha`. When neither
   * `DD_GIT_REPOSITORY_URL` nor `DD_TAGS` gives a `git.repository_url`, the
   * repository comes from GitHub Actions' `GITHUB_SERVER_URL` and
   * `GITHUB_REPOSITORY`, then Vercel's `VERCEL_GIT_*` variables. Whatever
   * the source, credentials other than the SSH user `git` are removed from
   * `git.repository_url`, and a commit or repository URL with a comma or
   * whitespace in it, or with nothing left once credentials are removed, is
   * left out.
   */
  tags?: Record<string, string>
}

/**
 * Creates a transport that ships logs to Datadog via the v2 logs intake API.
 * The log level lands in the `status` attribute (Datadog's default status
 * remapper). Meta fields ride along as searchable attributes, except that
 * `ddsource`, `message`, `service`, `status` and `timestamp` are reserved.
 * `tags` and the tags from `DD_TAGS`, `DD_ENV` and `DD_VERSION` overwrite
 * `meta.ddtags`, `hostname` (or `DD_HOSTNAME`) overwrites `meta.hostname`,
 * a valid `context.trace_id` overwrites `meta.trace_id` and replaces
 * `meta.span_id` with a valid `context.span_id`, or drops it when the context
 * has none, and a numeric `meta.status` is moved to `http.status_code`,
 * replacing `meta.http`.
 *
 * @throws {Error} When no API key is configured, or `site` is not a bare
 * Datadog site hostname.
 */
export const createDatadogTransport = (
  options: DatadogTransportOptions = {}
): AdapterTransport => {
  const apiKey = options.apiKey ?? envString('DD_API_KEY')
  if (!apiKey) {
    throw transportError(
      'Datadog',
      'missing API key. Set DD_API_KEY or pass apiKey to createDatadogTransport()'
    )
  }
  const site = checkSite(options.site ?? envString('DD_SITE') ?? DEFAULT_SITE)
  const configuredService = options.service ?? envString('DD_SERVICE')
  const hostname = options.hostname ?? envString('DD_HOSTNAME')
  const source = options.source ?? DEFAULT_SOURCE
  const { ddtags, hasCommit } = renderTags(options.tags)
  const { maxEntriesPerRequest } = options

  const recordTags = (entry: LogEntry): string => {
    const commit = hasCommit
      ? undefined
      : getPath(entry.meta, DEPLOYMENT_COMMIT_PATH)
    if (!isTagValue(commit)) {
      return ddtags
    }
    const tag = `${GIT_COMMIT_TAG}:${commit}`
    if (ddtags) {
      return `${ddtags},${tag}`
    }
    // With no tags of its own the transport keeps the record's ddtags.
    const { ddtags: own } = entry.meta
    if (typeof own !== 'string' || own === '') {
      return tag
    }
    return own
      .split(TAG_SEPARATORS)
      .some(piece => tagKey(piece) === GIT_COMMIT_TAG)
      ? own
      : `${own},${tag}`
  }

  const toEvent = (entry: LogEntry): Record<string, unknown> => {
    const event: Record<string, unknown> = {
      ...entry.meta,
      ddsource: source,
      message: defaultBody(entry),
      service: configuredService ?? recordService(entry) ?? DEFAULT_SOURCE,
      status: entry.level.toLowerCase(),
      timestamp: entry.timestamp.toISOString()
    }
    const { spanId, traceId } = traceIds(entry.meta)
    if (traceId) {
      event.trace_id = traceId
      if (spanId) {
        event.span_id = spanId
      } else {
        delete event.span_id
      }
    }
    const { error } = entry.meta
    // Error Tracking skips an error log with neither error.kind nor error.stack,
    // so a client error gets no kind.
    if (
      entry.level === 'ERROR' &&
      !isClientError(errorStatus(entry.meta)) &&
      isPlainObject(error) &&
      error.kind === undefined
    ) {
      const kind =
        typeof error.name === 'string' && error.name !== ''
          ? error.name
          : 'Error'
      event.error = { ...error, kind }
    }
    const eventTags = recordTags(entry)
    if (eventTags) {
      event.ddtags = eventTags
    }
    if (hostname) {
      event.hostname = hostname
    }
    if (typeof entry.meta.status === 'number') {
      event.http = { status_code: entry.meta.status }
    }
    const userId = idValue(getPath(entry.meta, USER_ID_PATH))
    if (userId !== undefined && event.usr === undefined) {
      event.usr = { id: userId }
    }
    return event
  }

  const report = createQueueReporter('Datadog', options.onError)
  // A 413 split encodes an entry again; the cache keeps it to one report.
  const encoded = new WeakMap<LogEntry, string>()
  const encode = (entry: LogEntry): string => {
    const cached = encoded.get(entry)
    if (cached !== undefined) {
      return cached
    }
    const { size, text, trimmed } = fitToLimit(toEvent(entry))
    if (trimmed > 0) {
      report(
        transportError(
          'Datadog',
          `a ${size}-byte log was over Datadog's 1 MB limit, so ${trimmed} field(s) were left out; the log names them in ${TRIMMED_FIELDS_KEY}`
        )
      )
    }
    encoded.set(entry, text)
    return text
  }

  return createAdapterTransport({
    body: entries => `[${entries.map(encode).join(',')}]`,
    headers: {
      'Content-Type': 'application/json',
      'DD-API-KEY': apiKey
    },
    name: 'Datadog',
    options: {
      ...options,
      // Anything but a large integer is left for the shared check to reject.
      maxEntriesPerRequest:
        maxEntriesPerRequest !== undefined &&
        Number.isInteger(maxEntriesPerRequest) &&
        maxEntriesPerRequest > MAX_ENTRIES_PER_REQUEST
          ? MAX_ENTRIES_PER_REQUEST
          : maxEntriesPerRequest
    },
    url: `https://http-intake.logs.${site}/api/v2/logs`
  })
}

export type { AdapterTransport } from './adapters/shared'
