import { AsyncLocalStorage } from 'node:async_hooks'
import { inspect } from 'node:util'
import type { SinkErrorContext } from '../interfaces'
import { runHook } from './hook'
import { aggregatedErrors, stringifyForLog } from './json'
import { sanitizeLogText } from './sanitize'
import { canReadStack } from './stack'
import { readKey, readOrUnserializable } from './unserializable'

const REPORT_INTERVAL_MS = 5000
/** Further in than the tree under a log line. */
const NEXT_LINE = '\n    '
/** Few failures hold more values, and the search has to end. */
const MAX_VALUES = 1000

/** The first members of a Map or a Set, which can hold millions. */
const membersOf = (value: object): unknown[] => {
  const members: unknown[] = []
  if (value instanceof Map || value instanceof Set) {
    for (const member of value) {
      if (members.push(member) === MAX_VALUES) {
        break
      }
    }
  }
  return members
}

/** What `inspect` prints under `value`. It runs no getter but those of an error. */
const valuesUnder = (value: object): unknown[] => {
  if (Array.isArray(value)) {
    return value.slice(0, MAX_VALUES)
  }
  if (ArrayBuffer.isView(value)) {
    return []
  }
  const fields = Reflect.ownKeys(value).map(
    key => Object.getOwnPropertyDescriptor(value, key)?.value
  )
  const held =
    value instanceof Error
      ? [readKey(value, 'cause'), aggregatedErrors(value)]
      : []
  return [...membersOf(value), ...fields, ...held]
}

/** Whether `inspect` can read the stack of every error it finds in `failure`. */
const canInspect = (failure: unknown): boolean => {
  const seen = new Set([failure])
  // A Set also hands out what is added to it on the way.
  for (const value of seen) {
    if (value instanceof Error && !canReadStack(value)) {
      return false
    }
    if (typeof value === 'object' && value && seen.size < MAX_VALUES) {
      for (const under of valuesUnder(value)) {
        seen.add(under)
      }
    }
  }
  return true
}

/**
 * The text a failure prints on stderr. Bun prints an error object with the
 * source lines it was thrown on, and in the minified build those come before
 * the message. `inspect` keeps the message, the stack, the cause and the own
 * properties without them.
 *
 * An error often quotes what a client sent, so no line may look like a log line.
 */
export const describeFailure = (error: unknown): string => {
  try {
    const text =
      readOrUnserializable(() => canInspect(error)) === false
        ? stringifyForLog(error)
        : inspect(error)
    return text
      .split('\n')
      .map(line => sanitizeLogText(line, Number.POSITIVE_INFINITY))
      .join(NEXT_LINE)
  } catch {
    // A reporter must not throw, and a hostile getter makes inspect throw.
    return '<a value that cannot be inspected>'
  }
}

/** Prints a failure; a console that throws must not take the caller with it. */
export const printFailure = (text: string): void =>
  runHook(() => console.error(text))

/** Says yes at most once every five seconds. */
export const createThrottle = (): (() => boolean) => {
  let last = Number.NEGATIVE_INFINITY
  return () => {
    const now = Date.now()
    // A clock set back would otherwise say no until it caught up.
    if (now >= last && now - last < REPORT_INTERVAL_MS) {
      return false
    }
    last = now
    return true
  }
}

/** Prints failures on stderr, at most one every five seconds, and tells whether it did. */
export const createPrinter = (label: string): ((error: unknown) => boolean) => {
  const isDue = createThrottle()
  return error => {
    if (!isDue()) {
      return false
    }
    printFailure(`[logixlysia] ${label}: ${describeFailure(error)}`)
    return true
  }
}

type ErrorHook = (context: SinkErrorContext) => void

/** The failure hooks that this code runs in, or that started it. */
const runningHooks = new AsyncLocalStorage<readonly object[]>()

/**
 * Whether `hook` itself logs this. When such a line is lost too, a call of the
 * hook would make it log again, and so on without end.
 */
export const isLoggedBy = (hook: object | undefined): boolean =>
  hook !== undefined && runningHooks.getStore()?.includes(hook) === true

/** Runs a failure hook so that `isLoggedBy` knows the lines it logs, now or later. */
export const runFailureHook = <T>(
  hook: (failure: T) => void,
  failure: T
): void => {
  const hooks = runningHooks.getStore() ?? []
  const running = hooks.includes(hook) ? hooks : [...hooks, hook]
  runHook(() => runningHooks.run(running, hook, failure))
}

/** Runs `call`, which a line of `hook` led to, as no longer a part of `hook`. */
export const runOutsideHook = <T>(
  hook: object | undefined,
  call: () => T
): T => {
  const hooks = runningHooks.getStore() ?? []
  return runningHooks.run(
    hooks.filter(running => running !== hook),
    call
  )
}

/** `source` is what failed, such as one transport of several. */
export type ErrorReporter = (
  error: unknown,
  onError?: ErrorHook,
  source?: object
) => void

export const createErrorReporter = (
  sink: SinkErrorContext['sink'],
  label: string
): ErrorReporter => {
  // One for each source: the first to fail on every request would otherwise
  // take each turn to print, and nobody would hear of the others.
  const printers = new WeakMap<object, (error: unknown) => boolean>()
  return (error, onError, source = printers) => {
    if (onError) {
      runFailureHook(onError, { error, sink })
      return
    }
    const print = printers.get(source) ?? createPrinter(label)
    printers.set(source, print)
    print(error)
  }
}

export const reportFormatError: ErrorReporter = createErrorReporter(
  'format',
  'failed to build a log record'
)
