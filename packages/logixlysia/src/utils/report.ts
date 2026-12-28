import { AsyncLocalStorage } from 'node:async_hooks'
import { inspect } from 'node:util'
import type { SinkErrorContext, Transport } from '../interfaces'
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

/**
 * The failure hooks behind a line: the one that logged it, and each one whose
 * own line that hook was called for.
 */
export type HooksBehind = readonly object[]

export const NO_HOOKS: HooksBehind = []

/** What one call of a transport lost, as the adapters it reached tell. */
export interface CallLosses {
  /** The hooks behind each line. */
  lines: Set<HooksBehind>
  /** Hears of the next loss, when the call has already failed. */
  onLater?: (error: unknown) => void
}

interface Scope {
  hooks: HooksBehind
  /** Of the call of a transport that this scope is for. */
  losses?: CallLosses
}

const scopes = new AsyncLocalStorage<Scope>()
/** Until a failure hook runs, no line has to ask which one logged it. */
let hookHasRun = false

/** The hooks behind a line that is logged now. */
export const hooksBehindLine = (): HooksBehind =>
  (hookHasRun && scopes.getStore()?.hooks) || NO_HOOKS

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

/**
 * The losses to call a transport with for the line that is logged now. A line
 * of the app needs none: its failure is reported whatever was lost with it.
 */
export const lossesOfLine = (): CallLosses | undefined => {
  const hooks = hooksBehindLine()
  return hooks.length > 0 ? { lines: new Set([hooks]) } : undefined
}

/**
 * Calls a transport so that the adapters it reaches tell `losses` what they
 * lost. The error cannot: a transport between them can wrap it, or throw it
 * again for another line.
 */
export const callWithLosses = <T>(losses: CallLosses, call: () => T): T =>
  scopes.run({ hooks: hooksBehindLine(), losses }, call)

/** For a `log()`. A function of its own, so that a line of the app makes no closure. */
export const logWithLosses = (
  losses: CallLosses,
  transport: Transport,
  ...line: Parameters<Transport['log']>
): ReturnType<Transport['log']> =>
  callWithLosses(losses, () => transport.log(...line))

/** Tells the call of a transport that runs now which lines a failed wait lost. */
export const tellLosses = (
  error: unknown,
  lines: Iterable<HooksBehind>
): void => {
  const losses = scopes.getStore()?.losses
  if (losses) {
    for (const hooks of lines) {
      losses.lines.add(hooks)
    }
    const { onLater } = losses
    losses.onLater = undefined
    onLater?.(error)
  }
}

/**
 * Reports the failed call of a transport with the hooks behind the lines it
 * lost, or with `undefined` when each is a line of the hook that would hear of
 * it. When no adapter told what was lost, the hooks behind the call count.
 * A transport can fail before an adapter inside it does, so after `undefined`
 * what the call loses later is reported too.
 */
export const reportLosses = (
  error: unknown,
  losses: CallLosses | undefined,
  isOwn: (hooks: HooksBehind) => boolean,
  report: (error: unknown, hooks: HooksBehind | undefined) => void
): void => {
  const told = losses?.lines.size ? [...losses.lines] : [hooksBehindLine()]
  const lines = told.filter(hooks => !isOwn(hooks))
  if (lines.length > 0) {
    report(error, hooksBehindLines(lines))
  } else {
    if (losses) {
      losses.onLater = later => reportLosses(later, losses, isOwn, report)
    }
    report(error, undefined)
  }
}

/** Runs `call` as what `hooks` led to, and not the line that is logged now. */
export const runBehind = <A extends unknown[], T>(
  hooks: HooksBehind,
  call: (...args: A) => T,
  ...args: A
): T => (hookHasRun ? scopes.run({ hooks }, call, ...args) : call(...args))

export const runFailureHook = <T>(
  hook: (failure: T) => void,
  failure: T,
  hooks: HooksBehind = hooksBehindLine()
): void => {
  hookHasRun = true
  const running = hooks.includes(hook) ? hooks : [...hooks, hook]
  runHook(() => scopes.run({ hooks: running }, hook, failure))
}

export const runOutsideHook = <T>(
  hook: object | undefined,
  call: () => T
): T => {
  const hooks = hooksBehindLine().filter(running => running !== hook)
  return scopes.run({ hooks }, call)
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
