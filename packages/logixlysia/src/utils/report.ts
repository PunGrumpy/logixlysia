import { AsyncLocalStorage } from 'node:async_hooks'
import { inspect } from 'node:util'
import type { SinkErrorContext } from '../interfaces'
import { runHook } from './hook'
import { isObject } from './is-record'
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

/**
 * The failure hooks behind a line: the one that logged it, and each one whose
 * own line that hook was called for.
 */
export type HooksBehind = readonly object[]

export const NO_HOOKS: HooksBehind = []
const runningHooks = new AsyncLocalStorage<HooksBehind>()
/** Until a failure hook runs, no line has to ask which one logged it. */
let hookHasRun = false

/** The hooks behind a line that is logged now. */
export const hooksBehindLine = (): HooksBehind =>
  (hookHasRun && runningHooks.getStore()) || NO_HOOKS

/**
 * A caller's hook can log. When that line is lost too, a call of the hook would
 * make it log again, and so on without end.
 */
export const isLoggedBy = (hook: object | undefined): boolean =>
  hook !== undefined && hooksBehindLine().includes(hook)

/** `hook`, unless the line that is logged now is its own. */
export const unlessOwn = <T extends object>(
  hook: T | undefined
): T | undefined => (isLoggedBy(hook) ? undefined : hook)

/**
 * The hooks behind one failure of several lines. A line of the app is reason
 * enough for a failure, so with one there are none. Without one a line of any
 * of the hooks may have caused it.
 */
export const hooksBehindLines = (lines: readonly HooksBehind[]): HooksBehind =>
  lines.some(({ length }) => length === 0)
    ? NO_HOOKS
    : [...new Set(lines.flat())]

/** Set for an error that lost more than the line whose caller gets it. */
const linesLost = new WeakMap<object, readonly HooksBehind[]>()

export const keepLinesLost = (
  error: unknown,
  lines: readonly HooksBehind[]
): void => {
  if (isObject(error)) {
    linesLost.set(error, lines)
  }
}

export const linesLostWith = (error: unknown): readonly HooksBehind[] =>
  (isObject(error) && linesLost.get(error)) || [hooksBehindLine()]

export const runBehind = <A extends unknown[]>(
  hooks: HooksBehind,
  call: (...args: A) => void,
  ...args: A
): void => {
  // Most often both are none.
  if (hooks === hooksBehindLine()) {
    call(...args)
  } else {
    runningHooks.run(hooks, call, ...args)
  }
}

export const runFailureHook = <T>(
  hook: (failure: T) => void,
  failure: T,
  hooks = hooksBehindLine()
): void => {
  hookHasRun = true
  const running = hooks.includes(hook) ? hooks : [...hooks, hook]
  runHook(() => runningHooks.run(running, hook, failure))
}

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

export type ErrorReporter = (
  error: unknown,
  onError?: ErrorHook,
  source?: object,
  hooks?: HooksBehind
) => void

export const createErrorReporter = (
  sink: SinkErrorContext['sink'],
  label: string
): ErrorReporter => {
  const printers = new WeakMap<object, (error: unknown) => boolean>()
  return (error, onError, source, hooks) => {
    if (onError) {
      runFailureHook(onError, { error, sink }, hooks)
      return
    }
    const key = source ?? printers
    const print = printers.get(key) ?? createPrinter(label)
    printers.set(key, print)
    print(error)
  }
}

export const reportFormatError: ErrorReporter = createErrorReporter(
  'format',
  'failed to build a log record'
)
