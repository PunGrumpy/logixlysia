import type { AdapterTransport } from './adapters/shared'
import type { LogDetails, LogLevel, Transport } from './interfaces'
import { entryTime } from './utils/entry-time'
import { UNSERIALIZABLE_TEXT } from './utils/unserializable'

const DEFAULT_MAX_DEPTH = 8
const DEFAULT_MAX_QUEUE = 1000
const MAX_CONCURRENT_CALLS = 8
const STDERR_REPORT_INTERVAL_MS = 5000

const CIRCULAR_REF = '[Circular]'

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

type Limiter = <T>(task: () => Promise<T>) => Promise<T>

interface QueuedRecord {
  level: LogLevel
  message: string
  meta?: Record<string, unknown>
  /** When the record was logged, fixed when it was queued. */
  time: Date
}

interface WalkContext {
  callOptions: NeuralCallOptions
  limit: Limiter
  maxDepth: number
  redactor: NeuralRedactor
  seen: ReadonlySet<object>
}

const resolveRedactor = (
  source: NeuralRedactorSource
): Promise<NeuralRedactor> => {
  try {
    return Promise.resolve(typeof source === 'function' ? source() : source)
  } catch (error) {
    return Promise.reject(error)
  }
}

const loadRedactorOnce = (
  source: NeuralRedactorSource
): (() => Promise<NeuralRedactor>) => {
  let cached: Promise<NeuralRedactor> | undefined
  return () => {
    cached ??= resolveRedactor(source)
    return cached
  }
}

const createLimiter = (max: number): Limiter => {
  const waiting: (() => void)[] = []
  let running = 0

  return async task => {
    if (running >= max) {
      const { promise, resolve }: PromiseWithResolvers<void> =
        Promise.withResolvers()
      waiting.push(resolve)
      await promise
    } else {
      running += 1
    }
    try {
      return await task()
    } finally {
      const wake = waiting.shift()
      if (wake === undefined) {
        running -= 1
      } else {
        wake()
      }
    }
  }
}

const withCallGroup = <T>(
  redactor: NeuralRedactor,
  body: (group?: string) => Promise<T>
): Promise<T> => {
  if (redactor.withCallGroup === undefined) {
    return body()
  }
  return redactor.withCallGroup(group => body(group))
}

const redactText = async (
  text: string,
  { callOptions, limit, redactor }: WalkContext
): Promise<string> => {
  if (text.length === 0) {
    return text
  }
  const { redactedText } = await limit(() =>
    redactor.redaction(text, callOptions)
  )
  return redactedText
}

interface ErrorField {
  enumerable: boolean
  key: string
  value: unknown
}

interface ErrorSnapshot {
  code?: number
  fields: ErrorField[]
  message: unknown
  name: unknown
  prototype: object | null
}

/** Where a value sits: the key `toJSON` is called with, and whether to call it. */
interface Slot {
  callToJson: boolean
  key: string
}

/**
 * An object as JSON.stringify reads it. `as-is` is delivered by reference,
 * and `serialized` is what `toJSON` returned or the primitive inside a
 * wrapper object.
 */
type Shape =
  | { error: ErrorSnapshot; kind: 'error' }
  | { fields: [string, unknown][]; kind: 'fields' }
  | { items: unknown[]; kind: 'items' }
  | { kind: 'as-is' }
  | { kind: 'serialized'; value: unknown }

type ToJson = (this: object, key: string) => unknown

// The tag names the wrapper and the prototype's valueOf checks it is one, as
// JSON.stringify unboxes by internal slot rather than by `instanceof`.
const BOXED_VALUE_OF = new Map<string, (this: object) => unknown>([
  ['[object BigInt]', BigInt.prototype.valueOf],
  ['[object Boolean]', Boolean.prototype.valueOf],
  ['[object Number]', Number.prototype.valueOf],
  ['[object String]', String.prototype.valueOf]
])

const readError = (error: Error): ErrorSnapshot => {
  const record = error as unknown as Record<string, unknown>
  return {
    code: error instanceof DOMException ? error.code : undefined,
    fields: Object.getOwnPropertyNames(error).map(key => ({
      enumerable: Object.prototype.propertyIsEnumerable.call(error, key),
      key,
      value: record[key]
    })),
    message: error.message,
    name: error.name,
    prototype: Object.getPrototypeOf(error) as object | null
  }
}

/**
 * Reads `value` in one synchronous step, so a getter, a Proxy trap or a Map
 * key that throws is caught before any model call. JSON.stringify would
 * throw on the same read.
 */
const readShape = (value: object, { callToJson, key }: Slot): Shape => {
  if (value instanceof Error) {
    return { error: readError(value), kind: 'error' }
  }
  if (callToJson) {
    // Before toJSON, since a Buffer has one. The model reads only strings,
    // so binary data is delivered unredacted rather than decoded.
    if (
      value instanceof Date ||
      value instanceof ArrayBuffer ||
      ArrayBuffer.isView(value)
    ) {
      return { kind: 'as-is' }
    }
    const { toJSON } = value as { toJSON?: unknown }
    if (typeof toJSON === 'function') {
      return { kind: 'serialized', value: (toJSON as ToJson).call(value, key) }
    }
  }
  const unbox = BOXED_VALUE_OF.get(Object.prototype.toString.call(value))
  if (unbox !== undefined) {
    return { kind: 'serialized', value: unbox.call(value) }
  }
  if (value instanceof Map) {
    return {
      fields: Array.from(value, ([entryKey, entry]: [unknown, unknown]) => [
        String(entryKey),
        entry
      ]),
      kind: 'fields'
    }
  }
  if (value instanceof Set || Array.isArray(value)) {
    return { items: [...(value as Iterable<unknown>)], kind: 'items' }
  }
  return { fields: Object.entries(value), kind: 'fields' }
}

const walker = {
  error: async (
    snapshot: ErrorSnapshot,
    context: WalkContext,
    depth: number
  ): Promise<Error> => {
    const clone = Object.create(snapshot.prototype) as Error &
      Record<string, unknown>
    // Defined, not assigned: DOMException's name and message are getter-only
    // accessors on the prototype, and assigning through them throws.
    const define = (key: string, value: unknown, enumerable: boolean): void => {
      Object.defineProperty(clone, key, {
        configurable: true,
        enumerable,
        value,
        writable: true
      })
    }
    const values = await Promise.all(
      snapshot.fields.map(({ key, value }) =>
        key === 'name'
          ? value
          : walker.value(value, context, depth + 1, {
              callToJson: true,
              key
            })
      )
    )
    // Same keys, order and enumerability as the original, so a transport
    // serializes the copy exactly as it would the original.
    for (const [index, { enumerable, key }] of snapshot.fields.entries()) {
      define(key, values[index], enumerable)
    }
    if (!Object.hasOwn(clone, 'name')) {
      define('name', snapshot.name, false)
    }
    if (!Object.hasOwn(clone, 'message')) {
      define(
        'message',
        await walker.value(snapshot.message, context, depth + 1, {
          callToJson: true,
          key: 'message'
        }),
        false
      )
    }
    if (snapshot.code !== undefined) {
      // The clone has no DOMException internal slot for the `code` getter.
      define('code', snapshot.code, false)
    }
    return clone
  },

  fields: async (
    fields: [string, unknown][],
    context: WalkContext,
    depth: number
  ): Promise<Record<string, unknown>> => {
    const entries = await Promise.all(
      fields.map(
        async ([key, value]) =>
          [
            key,
            await walker.value(value, context, depth + 1, {
              callToJson: true,
              key
            })
          ] as const
      )
    )
    // JSON.stringify does not call a toJSON found on what toJSON returned or
    // among a Map's entries. Left on the copy, the transport would call it.
    return Object.fromEntries(
      entries.filter(
        ([key, value]) => !(key === 'toJSON' && typeof value === 'function')
      )
    )
  },

  object: async (
    value: object,
    context: WalkContext,
    depth: number,
    slot: Slot
  ): Promise<unknown> => {
    if (context.seen.has(value)) {
      return CIRCULAR_REF
    }
    let shape: Shape
    try {
      shape = readShape(value, slot)
    } catch {
      return UNSERIALIZABLE_TEXT
    }
    if (shape.kind === 'as-is') {
      return value
    }

    const childContext: WalkContext = {
      ...context,
      seen: new Set(context.seen).add(value)
    }
    if (shape.kind === 'serialized') {
      // A toJSON that returns its own object is walked as that object.
      return await walker.value(
        shape.value,
        shape.value === value ? context : childContext,
        depth + 1,
        { callToJson: false, key: slot.key }
      )
    }
    if (shape.kind === 'error') {
      return await walker.error(shape.error, childContext, depth)
    }
    if (shape.kind === 'items') {
      return await Promise.all(
        shape.items.map((item, index) =>
          walker.value(item, childContext, depth + 1, {
            callToJson: true,
            key: String(index)
          })
        )
      )
    }
    return await walker.fields(shape.fields, childContext, depth)
  },

  value: (
    value: unknown,
    context: WalkContext,
    depth: number,
    slot: Slot
  ): Promise<unknown> => {
    if (typeof value === 'string') {
      return redactText(value, context)
    }
    if (value === null || typeof value !== 'object') {
      return Promise.resolve(value)
    }
    if (depth >= context.maxDepth) {
      return Promise.resolve(value)
    }
    return walker.object(value, context, depth, slot)
  }
}

interface Queue {
  drain: () => Promise<void>
  push: (task: () => Promise<void>) => boolean
  /** Records accepted and not yet delivered or dropped. */
  size: () => number
}

const createQueue = (maxQueue: number): Queue => {
  let tail: Promise<void> = Promise.resolve()
  let pending = 0

  const runAfter = async (
    prior: Promise<void>,
    task: () => Promise<void>
  ): Promise<void> => {
    try {
      await prior
      await task()
    } finally {
      pending -= 1
    }
  }

  return {
    drain: () => tail,
    push: (task: () => Promise<void>): boolean => {
      if (pending >= maxQueue) {
        return false
      }
      pending += 1
      tail = runAfter(tail, task)
      return true
    },
    size: () => pending
  }
}

/**
 * Waits for `work` until `signal` aborts, and tells whether `work` settled
 * first.
 */
const settlesBefore = async (
  work: Promise<void>,
  signal: AbortSignal | undefined
): Promise<boolean> => {
  if (!signal) {
    await work
    return true
  }
  if (signal.aborted) {
    return false
  }
  const { promise: aborted, resolve }: PromiseWithResolvers<boolean> =
    Promise.withResolvers()
  const stop = (): void => resolve(false)
  signal.addEventListener('abort', stop, { once: true })
  try {
    return await Promise.race([work.then(() => true), aborted])
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

const queueFullMessage = (maxQueue: number): string =>
  `[logixlysia] desertant: ${maxQueue} records already awaiting redaction; record dropped`

type FailureKind = 'delivery' | 'load' | 'queue-full' | 'redaction'

// loadRedactorOnce keeps a rejected load, so a model that failed to load stays
// failed for the life of the transport.
const FAILURE_DESCRIPTIONS = {
  delivery: 'the wrapped transport failed to deliver a record',
  load: {
    drop: 'the model failed to load and is not retried, so every record is dropped for the life of this transport',
    forward:
      'the model failed to load and is not retried, so every record is forwarded unredacted for the life of this transport'
  },
  redaction: 'the model failed to redact a record'
} as const

const IDENTIFIER_PATTERN = /^[A-Za-z_$][\w$]{0,63}$/u

/**
 * Reads `error[key]` only when it is a short identifier such as `TypeError` or
 * `ENOENT`. Anything else, including a getter that throws, gives `undefined`:
 * a reassigned name or code can hold the record's text.
 */
const readIdentifier = (
  error: unknown,
  key: 'code' | 'name'
): string | undefined => {
  if (
    error === null ||
    (typeof error !== 'object' && typeof error !== 'function')
  ) {
    return undefined
  }
  try {
    const value: unknown = Reflect.get(error, key)
    return typeof value === 'string' && IDENTIFIER_PATTERN.test(value)
      ? value
      : undefined
  } catch {
    return undefined
  }
}

// An error from the model or the wrapped transport can carry the record it
// failed on, so only its name and code are printed: its message, cause and
// other fields could put the unredacted record on stderr.
const describeFailure = (
  kind: Exclude<FailureKind, 'queue-full'>,
  error: unknown,
  onFailure: 'drop' | 'forward'
): string => {
  const description =
    kind === 'load'
      ? FAILURE_DESCRIPTIONS.load[onFailure]
      : FAILURE_DESCRIPTIONS[kind]
  const name = readIdentifier(error, 'name') ?? 'Error'
  const code = readIdentifier(error, 'code')
  const detail = code === undefined ? name : `${name}, code ${code}`
  return `[logixlysia] redaction transport: ${description} (${detail}); pass onError to receive the full error`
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

  const getRedactor = loadRedactorOnce(source)
  const queue = createQueue(maxQueue)
  let closed = false
  /** Set when a close gave up on the records still waiting for the model. */
  let abandoned = false
  const lastReportedAt = new Map<FailureKind, number>()

  const writeToStderr = (kind: FailureKind, error: unknown): void => {
    try {
      const now = Date.now()
      const last = lastReportedAt.get(kind) ?? Number.NEGATIVE_INFINITY
      if (now - last < STDERR_REPORT_INTERVAL_MS) {
        return
      }
      lastReportedAt.set(kind, now)
      console.error(
        kind === 'queue-full'
          ? queueFullMessage(maxQueue)
          : describeFailure(kind, error, onFailure)
      )
    } catch {
      // Reporting a failure must not take the log pipeline with it.
    }
  }

  const report = (kind: FailureKind, error: unknown): void => {
    if (onError === undefined) {
      writeToStderr(kind, error)
      return
    }
    try {
      onError(error)
    } catch {
      // A reporting hook that throws must not take the log pipeline with it.
    }
  }

  const notifyDropped = (
    reason: 'closed' | 'queue-full' | 'redaction-failed',
    count = 1
  ): void => {
    try {
      onDropped?.({ count, reason })
    } catch {
      // A hook that throws must not take the log pipeline with it.
    }
  }

  const pendingDeliveries = new Set<Promise<void>>()

  const track = async (
    delivery: Promise<void>,
    release: () => void
  ): Promise<void> => {
    try {
      await delivery
    } catch (error) {
      report('delivery', error)
    } finally {
      release()
    }
  }

  // A batching transport returns its whole send from log(); awaiting it here
  // would stall redaction of every later record behind one network round trip.
  const deliver = (
    level: LogLevel,
    message: string,
    meta: Record<string, unknown> | undefined,
    time: Date
  ): void => {
    const result = transport.log(level, message, meta, { time })
    if (result === undefined || result === null) {
      return
    }
    const tracked: Promise<void> = track(Promise.resolve(result), () => {
      pendingDeliveries.delete(tracked)
    })
    pendingDeliveries.add(tracked)
  }

  const waitForDeliveries = async (): Promise<void> => {
    await Promise.allSettled(pendingDeliveries)
  }

  const settleDeliveries = async (): Promise<void> => {
    await queue.drain()
    await waitForDeliveries()
  }

  const redactRecord = async (
    redactor: NeuralRedactor,
    message: string,
    meta: Record<string, unknown> | undefined,
    group?: string
  ): Promise<{ message: string; meta?: Record<string, unknown> }> => {
    const context: WalkContext = {
      callOptions: { group, labels, minimumConfidence },
      limit: createLimiter(MAX_CONCURRENT_CALLS),
      maxDepth,
      redactor,
      seen: new Set(meta === undefined ? [] : [meta])
    }
    return {
      message: await redactText(message, context),
      meta:
        includeMeta && meta !== undefined
          ? await walker.fields(Object.entries(meta), context, 0)
          : meta
    }
  }

  const deliverRecord = (record: QueuedRecord): void => {
    try {
      deliver(record.level, record.message, record.meta, record.time)
    } catch (error) {
      report('delivery', error)
    }
  }

  const failRecord = (
    kind: 'load' | 'redaction',
    error: unknown,
    record: QueuedRecord
  ): void => {
    if (abandoned) {
      return
    }
    report(kind, error)
    if (onFailure === 'forward') {
      deliverRecord(record)
      return
    }
    notifyDropped('redaction-failed')
  }

  const redactAndDeliver = async (record: QueuedRecord): Promise<void> => {
    if (abandoned) {
      return
    }

    let redactor: NeuralRedactor
    try {
      redactor = await getRedactor()
    } catch (error) {
      failRecord('load', error, record)
      return
    }
    if (abandoned) {
      return
    }

    let redacted: { message: string; meta?: Record<string, unknown> }
    try {
      redacted = await withCallGroup(redactor, group =>
        redactRecord(redactor, record.message, record.meta, group)
      )
    } catch (error) {
      failRecord('redaction', error, record)
      return
    }
    if (abandoned) {
      return
    }

    deliverRecord({
      level: record.level,
      message: redacted.message,
      meta: redacted.meta,
      time: record.time
    })
  }

  const log = (
    level: LogLevel,
    message: string,
    meta?: Record<string, unknown>,
    details?: LogDetails
  ): void => {
    if (closed) {
      notifyDropped('closed')
      return
    }
    const time = entryTime(details?.time)
    const accepted = queue.push(() =>
      redactAndDeliver({ level, message, meta, time })
    )

    if (!accepted) {
      report('queue-full', new Error(queueFullMessage(maxQueue)))
      notifyDropped('queue-full')
    }
  }

  const wrapped = transport as Partial<AdapterTransport>

  return {
    close: async (closeOptions?: { signal?: AbortSignal }) => {
      closed = true
      if (
        !(await settlesBefore(settleDeliveries(), closeOptions?.signal)) &&
        !abandoned
      ) {
        abandoned = true
        if (queue.size() > 0) {
          notifyDropped('closed', queue.size())
        }
      }
      await (closeOptions === undefined
        ? wrapped.close?.()
        : wrapped.close?.(closeOptions))
    },
    flush: async (flushOptions?: { signal?: AbortSignal }) => {
      await settlesBefore(queue.drain(), flushOptions?.signal)
      const flushWrapped = () =>
        flushOptions === undefined
          ? wrapped.flush?.()
          : wrapped.flush?.(flushOptions)
      if (pendingDeliveries.size === 0) {
        await flushWrapped()
        return
      }
      const [delivered] = await Promise.all([
        settlesBefore(waitForDeliveries(), flushOptions?.signal),
        flushWrapped()
      ])
      if (delivered) {
        await flushWrapped()
      }
    },
    log,
    minLevel: transport.minLevel
  }
}
