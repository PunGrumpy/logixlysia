import type { LogLevel, Transport } from './interfaces'
import { entryTime } from './utils/entry-time'
import { catchRejection } from './utils/hook'
import { unboxPrimitive } from './utils/json'
import {
  createThrottle,
  hooksBehindLine,
  logWithLosses,
  lossesOfLine,
  printFailure,
  reportLosses,
  runFailureHook
} from './utils/report'
import type { HooksBehind } from './utils/report'
import { settlesBefore } from './utils/settles-before'
import { canReadStack } from './utils/stack'
import {
  CIRCULAR_TEXT,
  readKey,
  UNSERIALIZABLE_TEXT
} from './utils/unserializable'

const DEFAULT_MAX_DEPTH = 8
const DEFAULT_MAX_QUEUE = 1000
const MAX_CONCURRENT_CALLS = 8

/** Detection options passed through to the model, mirroring Redact's `Options`. */
export interface NeuralCallOptions {
  /** Call-group id, so one record bills as a single call. Set by the wrapper. */
  group?: string
  /** Restrict redaction to these PII labels. Omit for the model's defaults. */
  labels?: Iterable<string>
  /** Neural confidence threshold, `0..1`. Deterministic recognizers always apply. */
  minimumConfidence?: number
}

/**
 * The part of `@desert-ant-labs/redact`'s `Redact` this wrapper uses. Declared
 * structurally so the package is never imported here, and so a stub, a
 * different model, or a remote service can be substituted in tests.
 */
export interface NeuralRedactor {
  redaction: (
    text: string,
    options?: NeuralCallOptions
  ) => Promise<{ redactedText: string }>
  /** Groups the calls made inside `body` into a single billed call, when supported. */
  withCallGroup?: <T>(body: (group: string) => Promise<T>) => Promise<T>
}

/**
 * A redactor, a promise for one, or a loader called once on the first record —
 * `Redact.load` can be passed directly, keeping model download off the boot path.
 * A loader that fails is not retried: every later record is then handled as a
 * redaction failure.
 */
export type NeuralRedactorSource =
  | (() => NeuralRedactor | Promise<NeuralRedactor>)
  | NeuralRedactor
  | Promise<NeuralRedactor>

export interface NeuralRedactionOptions {
  /**
   * Also walk `meta` and redact the strings inside it. Turning this off leaves
   * structured fields untouched and only masks the log message.
   * @default true
   */
  includeMeta?: boolean
  /** Restrict redaction to these PII labels. Omit for the model's defaults. */
  labels?: Iterable<string>
  /**
   * Nested levels of `meta` walked. Deeper values pass through unredacted.
   * @default 8
   */
  maxDepth?: number
  /**
   * Records allowed to wait for the model at once. Beyond this, records are
   * dropped and reported to {@link NeuralRedactionOptions.onError} rather than
   * queued without bound — redaction is far slower than logging, so a burst
   * must not grow the queue until the process runs out of memory. A dropped
   * record is never forwarded unredacted, whatever `onFailure` says.
   * @default 1000
   */
  maxQueue?: number
  /** Neural confidence threshold, `0..1`. Deterministic recognizers always apply. */
  minimumConfidence?: number
  /**
   * Called with how many records were lost and why: `closed` for a record
   * logged after `close()` or still waiting for the model when a close
   * reached its deadline, `queue-full`, or `redaction-failed`.
   */
  onDropped?: (info: {
    count: number
    reason: 'closed' | 'queue-full' | 'redaction-failed'
  }) => void
  /**
   * Called when loading, redaction or the wrapped transport's `log()` fails,
   * and when a record is dropped because the queue is full. Without it, each
   * kind of failure (a failed load, a failed redaction, a failed delivery, a
   * full queue) is written to stderr as one line, at most once every five
   * seconds per kind. For a full queue the line gives the queue size. For the
   * other kinds it names the error's class and, when it is a short
   * identifier, its code, and never its message, stack or other fields, which
   * can hold the unredacted record.
   */
  onError?: (error: unknown) => void
  /**
   * What to do with a record the model could not process. `'drop'` keeps the
   * failure closed: an unredacted record never reaches the transport. Choose
   * `'forward'` only when losing the log is worse than shipping raw PII.
   * @default 'drop'
   */
  onFailure?: 'drop' | 'forward'
}

/** A {@link Transport} whose records pass through the model before delivery. */
export interface RedactingTransport extends Transport {
  // The signature without an argument keeps `promise.then(transport.flush)`
  // type-checking for a promise of any type.
  /**
   * Awaits the records already queued, then flushes the wrapped transport
   * with the same options. If `signal` aborts first, it stops waiting; the
   * queued records are still delivered once the model is done with them.
   */
  flush: (() => Promise<void>) &
    ((options?: { signal?: AbortSignal }) => Promise<void>)
  /**
   * Awaits the queued records, closes the wrapped transport with the same
   * options, then drops later records. If `signal` aborts first, the records
   * still waiting for the model are reported in one
   * `onDropped({ count, reason: 'closed' })` and never delivered.
   */
  close: (() => Promise<void>) &
    ((options?: { signal?: AbortSignal }) => Promise<void>)
}

interface QueuedRecord {
  level: LogLevel
  message: string
  meta?: Record<string, unknown>
  /** When the record was logged, fixed when it was queued. */
  time: Date
}

type Redact = (text: string) => Promise<string>

/** Sends the texts of one record to the model, a few at a time. */
const createRedact = (
  redactor: NeuralRedactor,
  options: NeuralCallOptions
): Redact => {
  const waiting: (() => void)[] = []
  let calls = 0
  return async text => {
    if (text.length === 0) {
      return text
    }
    calls += 1
    if (calls > MAX_CONCURRENT_CALLS) {
      const { promise, resolve }: PromiseWithResolvers<void> =
        Promise.withResolvers()
      waiting.push(resolve)
      await promise
    }
    try {
      const { redactedText } = await redactor.redaction(text, options)
      return redactedText
    } finally {
      calls -= 1
      waiting.shift()?.()
    }
  }
}

/**
 * What the walk made of a value. In a box, because a promise that resolves with
 * an object calls its `then`: a query that nobody awaited would run, and its
 * rows would take the place of the redacted copy.
 */
interface Walked<T = unknown> {
  value: T
}

/** Redacts one value of an object. `jsonOf` is the object whose `toJSON` returned it. */
type Walk = (value: unknown, key: string, jsonOf?: object) => Promise<Walked>

/** Makes the redacted copy of an object that has been read. */
type MakeCopy = (walk: Walk) => Promise<Walked> | Walked

const copyError = (original: Error): MakeCopy => {
  const code = original instanceof DOMException ? original.code : undefined
  const own = canReadStack(original)
    ? Object.getOwnPropertyNames(original)
    : [...new Set(['cause', 'errors', ...Object.keys(original)])]
  const fields = own.map(key => ({
    enumerable: Object.prototype.propertyIsEnumerable.call(original, key),
    key,
    value: Reflect.get(original, key) as unknown
  }))
  const { message, name } = original
  const copy = Object.create(
    Object.getPrototypeOf(original) as object | null
  ) as object
  // Defined, not assigned: DOMException's name and message are getter-only
  // accessors on the prototype, and assigning through them throws.
  const define = (key: string, value: unknown, enumerable = false): void => {
    Object.defineProperty(copy, key, {
      configurable: true,
      enumerable,
      value,
      writable: true
    })
  }
  return async walk => {
    const walked = await Promise.all(
      fields.map(({ key, value }) =>
        key === 'name' ? { value } : walk(value, key)
      )
    )
    // Same keys, order and enumerability as the original, so a transport
    // serializes the copy exactly as it would the original.
    for (const [index, { enumerable, key }] of fields.entries()) {
      define(key, walked[index]?.value, enumerable)
    }
    if (!own.includes('name')) {
      define('name', name)
    }
    if (!own.includes('message')) {
      const { value } = await walk(message, 'message')
      define('message', value)
    }
    if (code !== undefined) {
      // The copy has no DOMException internal slot for the `code` getter.
      define('code', code)
    }
    return { value: copy }
  }
}

const copyRecord =
  (fields: [string, unknown][]) =>
  async (walk: Walk): Promise<Walked<Record<string, unknown>>> => {
    const walked = await Promise.all(
      fields.map(async ([key, given]) => {
        const { value } = await walk(given, key)
        return [key, value] as const
      })
    )
    // JSON.stringify does not call a toJSON found on what toJSON returned or
    // among a Map's entries. Left on the copy, the transport would call it.
    const kept = walked.filter(
      ([key, value]) => !(key === 'toJSON' && typeof value === 'function')
    )
    return { value: Object.fromEntries(kept) }
  }

/**
 * Reads `value` as JSON.stringify does, in one synchronous step, so a getter,
 * a Proxy trap or a Map key that throws is caught before any model call.
 */
const readObject = (
  value: object,
  key: string,
  callToJson: boolean
): MakeCopy => {
  if (value instanceof Error) {
    return copyError(value)
  }
  if (callToJson) {
    // Before toJSON, since a Buffer has one. The model reads only strings,
    // so binary data is delivered unredacted rather than decoded.
    if (
      value instanceof Date ||
      value instanceof ArrayBuffer ||
      ArrayBuffer.isView(value)
    ) {
      return () => ({ value })
    }
    const { toJSON } = value as { toJSON?: unknown }
    if (typeof toJSON === 'function') {
      const json: unknown = toJSON.call(value, key)
      return walk => walk(json, key, value)
    }
  }
  if (typeof value === 'function') {
    // JSON leaves out one that `toJSON` returned, without a look at its own.
    return () => ({ value: callToJson ? value : undefined })
  }
  const primitive = unboxPrimitive(value)
  if (primitive !== undefined) {
    return walk => walk(primitive, key)
  }
  if (value instanceof Map) {
    return copyRecord(
      Array.from(value, ([entryKey, entry]: [unknown, unknown]) => [
        String(entryKey),
        entry
      ])
    )
  }
  if (value instanceof Set || Array.isArray(value)) {
    const items = [...(value as Iterable<unknown>)]
    return async walk => {
      const walked = await Promise.all(
        items.map((item, index) => walk(item, String(index)))
      )
      return { value: walked.map(item => item.value) }
    }
  }
  return copyRecord(Object.entries(value))
}

/** A copy of `meta` with the strings in it redacted, down to `maxDepth` levels. */
const redactMeta = (
  meta: Record<string, unknown>,
  redact: Redact,
  maxDepth: number
): Promise<Walked<Record<string, unknown>>> => {
  const walkInside =
    (parents: ReadonlySet<object>, depth: number): Walk =>
    async (value, key, jsonOf) => {
      if (typeof value === 'string') {
        return { value: await redact(value) }
      }
      // JSON calls the `toJSON` of a function too.
      const isObject = typeof value === 'object' || typeof value === 'function'
      if (value === null || !isObject || depth >= maxDepth) {
        return { value }
      }
      // A toJSON that returns its own object is walked as that object.
      if (parents.has(value) && value !== jsonOf) {
        return { value: CIRCULAR_TEXT }
      }
      let makeCopy: MakeCopy
      try {
        makeCopy = readObject(value, key, jsonOf === undefined)
      } catch {
        return { value: UNSERIALIZABLE_TEXT }
      }
      return await makeCopy(walkInside(new Set(parents).add(value), depth + 1))
    }
  return copyRecord(Object.entries(meta))(walkInside(new Set([meta]), 1))
}

const IDENTIFIER_PATTERN = /^[A-Za-z_$][\w$]{0,63}$/u

/**
 * Reads `error[key]` only when it is a short identifier such as `TypeError` or
 * `ENOENT`: a reassigned name or code can hold the record's text.
 */
const readIdentifier = (
  error: unknown,
  key: 'code' | 'name'
): string | undefined => {
  const value = readKey(error as object, key)
  return typeof value === 'string' && IDENTIFIER_PATTERN.test(value)
    ? value
    : undefined
}

// An error from the model or the wrapped transport can carry the record it
// failed on, so only its name and code are printed: its message, cause and
// other fields could put the unredacted record on stderr.
const describeFailure =
  (what: string) =>
  (error: unknown): string => {
    const name = readIdentifier(error, 'name') ?? 'Error'
    const code = readIdentifier(error, 'code')
    const detail = code === undefined ? name : `${name}, code ${code}`
    return `[logixlysia] redaction transport: ${what} (${detail}); pass onError to receive the full error`
  }

/**
 * Wraps a transport so every record is passed through a PII model before it is
 * delivered. Redaction runs off the request path — {@link Transport.log}
 * returns immediately and the record is delivered once the model is done, in
 * the order it was logged.
 *
 * The wrapper fails closed by default: a record the model could not process is
 * dropped and reported through `onError`, never forwarded unredacted.
 *
 * Strings are redacted in the shape the transport will serialize: plain
 * objects, arrays, errors, `Map` and `Set` contents, class instance fields and
 * the result of `toJSON`, down to `maxDepth` levels of `meta`. A `Map`, `Set`
 * or class instance therefore reaches the transport as the plain object or
 * array it serializes to, and a `String`, `Number` or `Boolean` object as its
 * primitive. Object and `Map` keys are not redacted. A `Date` is delivered as
 * it is, and binary data (`Buffer`, typed arrays, `ArrayBuffer`) is delivered
 * unredacted, so do not log text as bytes.
 *
 * @param transport The transport to protect. Its `flush`, if any, is preserved.
 * @param source The model, a promise for it, or a loader run on the first record.
 */
export const withRedaction = (
  transport: Transport,
  source: NeuralRedactorSource,
  options: NeuralRedactionOptions = {}
): RedactingTransport => {
  const {
    includeMeta = true,
    labels,
    maxDepth = DEFAULT_MAX_DEPTH,
    maxQueue = DEFAULT_MAX_QUEUE,
    minimumConfidence,
    onDropped,
    onError,
    onFailure = 'drop'
  } = options
  let closed = false
  /** Set when a close gave up on the records still waiting for the model. */
  let abandoned = false
  /** Kept when it rejects too: a load that fails is not retried. */
  let loading: Promise<NeuralRedactor> | undefined
  /** Records accepted and not yet delivered or dropped. */
  let pending = 0
  /** Settles when the last of them is. */
  let tail: Promise<void> = Promise.resolve()
  const deliveries = new Set<Promise<void>>()

  const isOwn = (hooks: HooksBehind): boolean =>
    [onDropped, onError].some(hook => hook && hooks.includes(hook))
  const isHookLine = (): boolean => isOwn(hooksBehindLine())

  /** Each kind of failure is printed at most once every five seconds. */
  const createReport = (
    describe: (error: unknown) => string
  ): ((error: unknown, hooks?: HooksBehind) => void) => {
    const isDue = createThrottle()
    return (error, hooks) => {
      if (onError) {
        runFailureHook(onError, error, hooks)
      } else if (isDue()) {
        printFailure(describe(error))
      }
    }
  }
  const outcome = onFailure === 'forward' ? 'forwarded unredacted' : 'dropped'
  const reportLoad = createReport(
    describeFailure(
      `the model failed to load and is not retried, so every record is ${outcome} for the life of this transport`
    )
  )
  const reportRedaction = createReport(
    describeFailure('the model failed to redact a record')
  )
  const reportDelivery = createReport(
    describeFailure('the wrapped transport failed to deliver a record')
  )
  const queueFull = `[logixlysia] desertant: ${maxQueue} records already awaiting redaction; record dropped`
  const reportQueueFull = createReport(() => queueFull)

  const notifyDropped = (
    reason: 'closed' | 'queue-full' | 'redaction-failed',
    count = 1
  ): void => {
    if (onDropped) {
      runFailureHook(onDropped, { count, reason })
    }
  }

  // Its callers do not await it: a batching transport returns its whole send
  // from log(), and every later record would wait for that network round trip.
  const deliver = async (record: QueuedRecord): Promise<void> => {
    const { level, message, meta, time } = record
    const { promise: delivery, resolve }: PromiseWithResolvers<void> =
      Promise.withResolvers()
    const losses = lossesOfLine()
    try {
      const sent = losses
        ? logWithLosses(losses, transport, level, message, meta, { time })
        : transport.log(level, message, meta, { time })
      if (sent) {
        // Not `sent`: a lazy thenable sends again when it is awaited again.
        deliveries.add(delivery)
        await sent
      }
    } catch (error) {
      // A batching transport can lose the lines of others with this one.
      reportLosses(error, losses, isOwn, (failure, hooks) => {
        if (hooks) {
          reportDelivery(failure, hooks)
        }
      })
    }
    deliveries.delete(delivery)
    resolve()
  }

  const waitForDeliveries = async (): Promise<void> => {
    await Promise.all(deliveries)
  }

  const redactRecord = async (
    redactor: NeuralRedactor,
    { message, meta }: QueuedRecord,
    group?: string
  ): Promise<Pick<QueuedRecord, 'message' | 'meta'>> => {
    const redact = createRedact(redactor, { group, labels, minimumConfidence })
    const redacted = await redact(message)
    const walked =
      includeMeta && meta !== undefined
        ? await redactMeta(meta, redact, maxDepth)
        : { value: meta }
    return { message: redacted, meta: walked.value }
  }

  const load = async (): Promise<NeuralRedactor> =>
    await (typeof source === 'function' ? source() : source)
  // The first record reports a promise that rejects. Until then nobody waits
  // for it, and Node would end the process. One of its own class is left alone:
  // a lazy promise starts to load when something waits for it.
  if (source?.constructor === Promise) {
    catchRejection(source)
  }

  const redactAndDeliver = async (record: QueuedRecord): Promise<void> => {
    let report = reportLoad
    try {
      loading ??= load()
      const redactor = await loading
      if (abandoned) {
        return
      }
      report = reportRedaction
      // Read in here: a model whose call group returns nothing fails its own
      // record, not every record queued behind it.
      const { message, meta } = await (redactor.withCallGroup === undefined
        ? redactRecord(redactor, record)
        : redactor.withCallGroup(group =>
            redactRecord(redactor, record, group)
          ))
      if (!abandoned) {
        deliver({ ...record, message, meta })
      }
    } catch (error) {
      if (abandoned) {
        return
      }
      const fromHook = isHookLine()
      if (!fromHook) {
        report(error)
      }
      if (onFailure === 'forward') {
        deliver(record)
      } else if (!fromHook) {
        notifyDropped('redaction-failed')
      }
    } finally {
      pending -= 1
    }
  }

  return {
    close: async (...args: [options?: { signal?: AbortSignal }]) => {
      closed = true
      const signal = args[0]?.signal
      if (await settlesBefore(tail, signal)) {
        await settlesBefore(waitForDeliveries(), signal)
      } else if (pending > 0 && !abandoned) {
        abandoned = true
        notifyDropped('closed', pending)
      }
      await transport.close?.(...args)
    },
    flush: async (...args: [options?: { signal?: AbortSignal }]) => {
      const signal = args[0]?.signal
      await settlesBefore(tail, signal)
      const wasDelivering = deliveries.size > 0
      const [isDelivered] = await Promise.all([
        settlesBefore(waitForDeliveries(), signal),
        transport.flush?.(...args)
      ])
      if (wasDelivering && isDelivered) {
        await transport.flush?.(...args)
      }
    },
    log: (level, message, meta, details) => {
      if (closed) {
        if (!isHookLine()) {
          notifyDropped('closed')
        }
        return
      }
      const time = entryTime(details?.time)
      if (pending >= maxQueue) {
        if (!isHookLine()) {
          reportQueueFull(new Error(queueFull))
          notifyDropped('queue-full')
        }
        return
      }
      pending += 1
      tail = tail.then(() => redactAndDeliver({ level, message, meta, time }))
    },
    minLevel: transport.minLevel
  }
}
