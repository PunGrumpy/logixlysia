import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { levelRank } from '../../src/helpers/level'
import type { LogLevel, LogRotationConfig } from '../../src/interfaces'
import { parseLine } from './app'
import type { AppModel, Fail, Feed, Got, Line } from './app'
import { secrets, tokensOf } from './payload'
import { now } from './sim'
import { STREAM_STEP_MS } from './traffic'
import { keyOf } from './vendor'
import type { Seen } from './vendor'

const KEY = /vt\d+k/u

export const checkText = (
  fail: Fail,
  where: string,
  text: string,
  never: ReadonlySet<string>,
  redacts: boolean
): void => {
  const leaked =
    KEY.exec(text)?.[0] ??
    [...never, ...(redacts ? secrets : [])].find(value => text.includes(value))
  if (leaked !== undefined) {
    fail('redaction', `${where} shows ${leaked}: ${text.slice(0, 300)}`)
  }
}

/** Whether an `onDropped` logged it. */
const isEcho = ({ text }: Seen): boolean => text.includes('lost some')

/** How many lines that an `onDropped` logged may be lost without a call. */
export const lostEchoes = ({ riskyEchoes, vendor }: Feed): number =>
  Math.max(0, riskyEchoes - vendor.stored.filter(isEcho).length)

const visible = (line: Line): boolean => !line.held || line.scope.rescued

const shownLine = (line: Line | (Got & { tokens: string[] })): string => {
  const what = 'scope' in line ? `${line.scope.label}: ` : ''
  return `${what}${line.level} ${line.status ?? '-'} [${line.tokens.join(' ')}]`
}

/** Why a line is not the one that was logged; `undefined` when it is. */
const difference = (line: Line, got: Got): string | undefined => {
  if (line.level !== got.level) {
    return `level ${got.level}, not ${line.level}`
  }
  if (line.status !== got.status) {
    return `status ${got.status}, not ${line.status}`
  }
  if (
    line.time !== got.time &&
    !(line.about && Math.abs(got.time - line.time) <= 2 * STREAM_STEP_MS)
  ) {
    return `time is off by ${got.time - line.time}ms`
  }
  const lasted = got.time - line.scope.start
  if (got.durationMs !== undefined && Math.abs(got.durationMs - lasted) > 1) {
    return `duration ${got.durationMs}ms, not ${lasted}ms`
  }
}

/**
 * Pairs what a sink got with what was logged: each line once, with exactly
 * the context it had then. Returns the lines that never came.
 */
const matchLines = (
  fail: Fail,
  where: string,
  expected: readonly Line[],
  got: readonly Got[]
): Line[] => {
  const waiting = new Map<string, Line[]>()
  for (const line of expected) {
    const key = line.tokens.join(' ')
    waiting.set(key, [...(waiting.get(key) ?? []), line])
  }
  const strangers: (Got & { tokens: string[] })[] = []
  for (const item of got) {
    const tokens = tokensOf(item.text)
    const lines = waiting.get(tokens.join(' ')) ?? []
    const index = Math.max(
      0,
      lines.findIndex(line => difference(line, item) === undefined)
    )
    const [line] = lines.splice(index, 1)
    if (line === undefined) {
      strangers.push({ ...item, tokens })
      continue
    }
    const wrong = difference(line, item)
    if (wrong !== undefined) {
      fail('truth', `${where}: ${shownLine(line)} has ${wrong}`)
    }
  }
  const missing = [...waiting.values()].flat()
  for (const stranger of strangers) {
    const own = missing.find(line =>
      line.tokens.some(
        one => /[mq]/u.test(one) && stranger.tokens.includes(one)
      )
    )
    fail(
      own ? 'context' : 'access-line',
      `${where}: wrote ${shownLine(stranger)}, ${own ? `logged as ${shownLine(own)}` : 'which was not logged, or not twice'}`
    )
  }
  return missing
}

const reportMissing = (fail: Fail, where: string, missing: Line[]): void => {
  const [first] = missing
  if (first) {
    fail(
      'access-line',
      `${where}: ${missing.length} lines missing, the first ${shownLine(first)}`
    )
  }
}

const accepts = (line: Line, minLevel: LogLevel | undefined): boolean =>
  visible(line) &&
  (minLevel === undefined || levelRank(line.level) >= levelRank(minLevel))

export const checkSinks = (
  fail: Fail,
  app: AppModel,
  printed: readonly Got[],
  never: ReadonlySet<string>
): void => {
  const { config, lines, name, sinks } = app
  const written = config.disableInternalLogger
    ? []
    : [{ got: printed as Got[], minLevel: undefined, name: 'console' }]
  for (const sink of [...sinks, ...written]) {
    const where = `${name} ${sink.name}`
    const got = sink.got.filter(item => !item.issue && !isEcho(item))
    reportMissing(
      fail,
      where,
      matchLines(
        fail,
        where,
        lines.filter(line => accepts(line, sink.minLevel)),
        got
      )
    )
    for (const { text } of got) {
      checkText(fail, where, text, never, config.autoRedact === true)
    }
  }
}

const rank = ({ level }: Got): number => levelRank(level as LogLevel)

/**
 * Only a full queue lost entries here, so no loss may have had a quieter entry
 * waiting beside it: one that was there at every drop it can have gone by.
 */
const checkEviction = (
  fail: Fail,
  { full, got, name, redactsFirst, vendor }: Feed,
  left: ReadonlyMap<string, number>
): void => {
  const last = full.at(-1)
  // A batch in parts has left the queue before all of it arrived.
  if (!vendor.wholeBatches || redactsFirst || !last) {
    return
  }
  const waited = got
    .map((item, index) => ({ index, item }))
    .filter(({ item }) => (vendor.arrivals.get(keyOf(item)) ?? 0) > last.at)
  for (const [index, item] of got.entries()) {
    const first = full.find(({ handed }) => handed > index)
    const passed =
      first &&
      !isEcho(item) &&
      (left.get(keyOf(item)) ?? 0) > 0 &&
      waited.find(
        other => other.index < first.handed && rank(other.item) < rank(item)
      )
    if (passed) {
      fail(
        'delivery',
        `${name}: dropped ${keyOf(item)} while ${keyOf(passed.item)} waited`
      )
      return
    }
  }
}

/** Every entry is stored once or counted by `onDropped` once, but for the lines it logs itself. */
export const checkDelivery = (fail: Fail, feed: Feed): void => {
  const { dropReasons, dropped, full, got, name, unheard, vendor } = feed
  const left = new Map<string, number>()
  for (const item of got) {
    const key = keyOf(item)
    left.set(key, (left.get(key) ?? 0) + 1)
  }
  let delivered = 0
  for (const item of vendor.stored) {
    const key = keyOf(item)
    const count = left.get(key)
    if (count === undefined) {
      fail(
        'truth',
        `${name}: the vendor stored '${key}', which was not logged so`
      )
    } else if (count > 0) {
      left.set(key, count - 1)
      delivered += 1
    } else if (!vendor.mayRepeat(key)) {
      fail('delivery', `${name}: stored twice: ${key}`)
    }
  }
  // A part of a split batch can be delivered before a later part is given up.
  const unsure =
    vendor.sawSplit && dropReasons.has('closed') ? got.length : vendor.ambiguous
  const total = delivered + dropped + unheard
  if (total + lostEchoes(feed) < got.length || total > got.length + unsure) {
    fail(
      'delivery',
      `${name}: ${got.length} logged, ${delivered} delivered and ${dropped} counted as dropped (${[...dropReasons].join(', ')})`
    )
  }
  if (unsure === 0 && dropReasons.size === 1 && full.length > 0) {
    checkEviction(fail, feed, left)
  }
}

export interface LogFile {
  apps: AppModel[]
  faults: boolean
  path: string
  rotation?: LogRotationConfig
}

const orderOf = (name: string): bigint =>
  BigInt(/-(?<order>\d+)(?:\.gz)?$/u.exec(name)?.groups?.order ?? 0)

const compareOrder = (a: string, b: string): number =>
  orderOf(a) < orderOf(b) ? -1 : 1

const checkRetention = (
  fail: Fail,
  { rotation }: LogFile,
  archives: number,
  missing: Line[],
  expected: Line[]
): void => {
  const maxFiles = rotation?.maxFiles
  const newest = Math.max(
    ...missing.map(({ about, time }) => (about ? 0 : time))
  )
  if (typeof maxFiles === 'number') {
    if (archives > maxFiles || (missing.length > 0 && archives < maxFiles)) {
      fail('rotation', `${archives} archives kept, with maxFiles ${maxFiles}`)
    }
    const lost = new Set(missing)
    const newestLost = Math.max(...missing.map(({ seq = 0 }) => seq))
    if (expected.some(one => !lost.has(one) && Number(one.seq) < newestLost)) {
      fail('rotation', 'an archive was deleted and an older one was kept')
    }
  } else if (newest > now() - 3_600_000) {
    fail(
      'rotation',
      `a file ${now() - newest}ms old was deleted, with maxFiles ${maxFiles}`
    )
  }
}

/** The live file and its archives, oldest first. */
const namesOf = (live: string): string[] => {
  try {
    return readdirSync(path.dirname(live))
      .filter(name => name.startsWith('app.log'))
      .toSorted(compareOrder)
  } catch {
    // Nothing was logged, or the directory could not be made.
    return []
  }
}

/** Once a flush ended in time, no archive still waits for its compression. */
export const checkArchives = (
  fail: Fail,
  { faults, path: live, rotation }: LogFile
): void => {
  const raw = namesOf(live).find(name => /\d$/u.test(name))
  if (rotation?.compress && !faults && raw) {
    fail('flush', `a flush ended before ${raw} was compressed`)
  }
}

/** Reads one file back, and checks what can be told from it alone. */
const readLog = (
  fail: Fail,
  { apps, faults, path: live, rotation }: LogFile,
  full: string
): Got[] => {
  const raw = readFileSync(full)
  const name = path.basename(full)
  const text = (name.endsWith('.gz') ? gunzipSync(raw) : raw).toString()
  const lines = text.split('\n').slice(0, -1)
  const got = lines.flatMap(line => {
    const item = parseLine(line)
    if (!item) {
      fail(
        'rotation',
        `${name} holds a line that is no record: ${line.slice(0, 200)}`
      )
    }
    return item ? [item] : []
  })
  const { mode, mtimeMs } = statSync(full)
  if (mode % 0o1000 !== 0o600) {
    fail('rotation', `${name} can be read by others`)
  }
  if (faults) {
    return got
  }
  // A file is rotated at the line that takes it past maxSize.
  const last = full === live ? 0 : Buffer.byteLength(lines.at(-1) ?? '') + 1
  const maxSize = Number(rotation?.maxSize ?? Number.POSITIVE_INFINITY)
  if (Buffer.byteLength(text) - last > maxSize) {
    fail(
      'rotation',
      `${name} has ${text.length} bytes, with maxSize ${maxSize}`
    )
  }
  // A line that sampling held back is older than its write.
  if (!apps.some(({ config }) => config.sampling)) {
    const timesOf = got.map(({ time }) => time)
    const newest = Math.max(...timesOf)
    if (mtimeMs - newest > 60_000) {
      fail('rotation', `${name} is dated ${mtimeMs - newest}ms after its end`)
    }
    if (rotation?.interval && newest - Math.min(...timesOf) > 3_660_000) {
      fail('rotation', `${name} holds more than one interval`)
    }
  }
  if (rotation?.compress && full !== live && !name.endsWith('.gz')) {
    fail('rotation', `${name} was not compressed`)
  }
  return got
}

export const checkFile = (
  fail: Fail,
  file: LogFile,
  never: ReadonlySet<string>
): void => {
  const { apps, path: live, rotation } = file
  const directory = path.dirname(live)
  const names = namesOf(live)
  const archives = names.filter(name => name !== 'app.log')
  const got: Got[] = []
  for (const name of [...archives, ...names.filter(one => one === 'app.log')]) {
    got.push(...readLog(fail, file, path.join(directory, name)))
  }
  for (const { text } of got) {
    checkText(
      fail,
      'file',
      text,
      never,
      apps.every(app => app.config.autoRedact === true)
    )
  }
  const expected = apps.flatMap(app =>
    app.lines.filter(line => accepts(line, undefined))
  )
  const missing = matchLines(fail, 'file', expected, got)
  const reported = apps
    .flatMap(app => app.errors)
    .filter(({ sink }) => sink === 'file').length
  if (rotation?.maxFiles !== undefined && missing.length > 0) {
    checkRetention(fail, file, archives.length, missing, expected)
  } else if (missing.length !== reported) {
    fail(
      'rotation',
      `${missing.length} lines are in no file, and ${reported} were reported lost`
    )
  }
}
