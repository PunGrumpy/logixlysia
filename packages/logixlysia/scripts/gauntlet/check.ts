import { gunzipSync } from 'node:zlib'
import type { MemoryRecord } from '../../src/testing'
import { keyOf } from './app'
import type { App, Line, Report, Run } from './app'
import { disk } from './disk'
import { FORBIDDEN, STALE_TIME_TEXT } from './payload'
import type { Plan } from './plan'
import { URL_SECRET } from './vendor'
import type { Vendor } from './vendor'

export interface Got {
  key: string
  level?: string
  record?: MemoryRecord
  text: string
}

const TOKEN = /[ct](?<c>\d+)[rx]|m(?<m>\d+)q/gu

export const checkText = (
  report: Report,
  where: string,
  text: string,
  redacts: boolean
): void => {
  if (text.includes(URL_SECRET)) {
    report('leak', `${where} shows the endpoint's secret: ${text}`)
  }
  const found = redacts
    ? FORBIDDEN.find(value => text.includes(value))
    : undefined
  if (found ?? (text.includes('stalevalue') || STALE_TIME_TEXT.test(text))) {
    report(
      'leak',
      `${where} shows ${found ?? 'a later value'}: ${text.slice(0, 400)}`
    )
  }
}

/** The run a key belongs to. */
const idOf = (key: string): number => Number(/\d+/u.exec(key)?.[0])

/** What a sink that apps share holds of one of them. */
export const ownOf = (app: App, got: Got[]): Got[] => {
  const own = new Set(app.runs.map(({ id }) => id))
  return got.filter(({ key }) => own.has(idOf(key)))
}

/** A line whose last context a race decides is known by its run alone. */
const looseKey = (key: string, loose: ReadonlySet<number>): string =>
  key.startsWith('c') && loose.has(idOf(key)) ? `c${idOf(key)}` : key

const checkRecord = (
  report: Report,
  where: string,
  { run, line }: { line: Line; run: Run },
  { level, record, text }: Got,
  timed: boolean
): void => {
  const what = `${where} ${line.key}`
  if (line.sure && level !== undefined && level !== line.level) {
    report('level', `${what} has ${level}, not ${line.level}`)
  }
  const strange = [...text.matchAll(TOKEN)].find(
    ({ groups, 0: token }) =>
      !token.startsWith('t') && Number(groups?.c ?? groups?.m) !== run.id
  )
  if (strange) {
    report('mixed', `${what} carries ${strange[0]} of another request`)
  }
  if (!record) {
    return
  }
  if (Number.isNaN(record.timestamp.getTime())) {
    report('timing', `${what} has no valid time`)
  }
  const kept = run.kept.find(({ key }) => key === line.key)
  if (kept && !text.includes(kept.text)) {
    report('over-masked', `${what} lost ${kept.text}: ${text.slice(0, 300)}`)
  }
  if (line.calm && record.error !== undefined) {
    report('level', `${what} has an error: ${text.slice(0, 300)}`)
  }
  if (record.status !== line.status) {
    report('status', `${what} has ${record.status}, not ${line.status}`)
  }
  if (run.requestId && record.requestId !== run.requestId) {
    report('mixed', `${what} has request id ${record.requestId}`)
  }
  const began = record.timestamp.getTime() - (record.durationMs ?? 0)
  if (
    timed &&
    Math.abs(began - Date.now() + performance.now() - line.start) > 1
  ) {
    report(
      'timing',
      `${what} is off by ${began - Date.now() + performance.now() - line.start}ms`
    )
  }
}

/** Compares what a sink got with what the app logged, line by line. */
export const checkSink = (
  report: Report,
  where: string,
  app: App,
  got: Got[],
  timed: boolean,
  isElsewhere: (line: Line) => boolean = () => false
): string[] => {
  const loose = new Set(
    app.runs
      .filter(run => run.lines.some(line => !line.sure))
      .map(run => run.id)
  )
  const waiting = new Map<string, { line: Line; run: Run }[]>()
  const drawn = new Set<Line>()
  for (const run of app.runs) {
    for (const line of run.lines) {
      const key = looseKey(line.key, loose)
      waiting.set(key, [...(waiting.get(key) ?? []), { line, run }])
    }
  }
  for (const item of got) {
    const key = looseKey(item.key, loose)
    const lines = waiting.get(key)
    const found = lines?.shift()
    if (found === undefined) {
      report(
        lines ? 'dup-line' : 'mixed',
        `${where} has ${lines ? 'twice' : 'an unknown'} ${item.key}: ${item.text.slice(0, 300)}`
      )
      continue
    }
    if (item.record && found.line.visible === 'maybe') {
      drawn.add(found.line)
      found.line.visible = 'yes'
    }
    if (found.line.visible === 'no') {
      report('filter', `${where} shows ${key}, which is filtered out`)
    }
    checkRecord(report, where, found, item, timed)
    checkText(report, where, item.text, app.plan.autoRedact)
  }
  const left = [...waiting.values()].flat()
  if (where.endsWith('memory')) {
    // It says how each roll fell, which the other sinks then have to follow.
    for (const { line, run } of left.filter(
      one => one.line.visible === 'maybe'
    )) {
      line.visible = 'no'
      const isOver = run.lines.some(one => one.final) && !loose.has(run.id)
      if (isOver && run.lines.some(one => drawn.has(one))) {
        report('sampling', `${where} has only some lines of run ${run.id}`)
      }
    }
  }
  const missing = left
    .filter(({ line }) => line.visible === 'yes' && !isElsewhere(line))
    .map(({ line }) => line.key)
  // What a file misses is weighed against what was reported, by its caller.
  if (missing.length > 0 && !where.startsWith('file')) {
    report(
      'lost-line',
      `${where} misses ${missing.length}: ${missing.join(' ')}`
    )
  }
  return missing
}

const RANKS = ['DEBUG', 'INFO', 'WARNING', 'ERROR']

/** Plays each drop of a full queue again: the oldest of the quietest goes. */
const checkPriority = (report: Report, vendor: Vendor, app: App): void => {
  const { arrived, fulls, kind, options } = vendor
  const least = RANKS.indexOf(options.minLevel ?? 'DEBUG')
  const entries = [...app.logged]
    .map(([key, level], at) => ({ at, key, rank: RANKS.indexOf(level) }))
    .filter(({ rank }) => rank >= least)
  const victims = new Set<string>()
  for (const { logged, step } of fulls) {
    const known = entries.filter(
      ({ at, key }) => at < logged && !victims.has(key)
    )
    if (known.some(({ key }) => arrived.get(key) === step)) {
      // Taken in the same turn, before or after the drop.
      return
    }
    const added = known.pop()
    const held = known.filter(
      ({ key }) => (arrived.get(key) ?? step + 1) > step
    )
    const quietest = Math.min(...held.map(({ rank }) => rank))
    const victim =
      added && added.rank <= quietest
        ? added
        : held.find(({ rank }) => rank === quietest)
    if (victim && arrived.has(victim.key)) {
      report('priority', `${kind} was full and did not give up ${victim.key}`)
      return
    }
    victims.add(victim?.key ?? '')
  }
}

interface Balance {
  facts: string
  handed: string[]
  lost: string[]
}

/** Whether the counts of a queue are what became of its entries. */
const checkCounts = (
  report: Report,
  vendor: Vendor,
  { facts, handed, lost }: Balance,
  [app, ...others]: App[]
): void => {
  const { dropped, failed, kind, options } = vendor
  const { closed = 0, rejected = 0 } = dropped
  const failures = dropped['send-failed'] ?? 0
  const full = dropped['queue-full'] ?? 0
  if (closed + failures + full > lost.length) {
    report('accounting', `${kind} counts too many: ${facts}`)
  }
  if (rejected !== vendor.rejected) {
    report('accounting', `${kind} refused ${vendor.rejected}: ${facts}`)
  }
  if (closed > 0) {
    return
  }
  if (failures > lost.filter(key => failed.has(key)).length) {
    report('accounting', `${kind} gave up what it never sent: ${facts}`)
  }
  const room = options.maxPendingBatches * options.maxBatchSize
  if (full > 0 && handed.length <= room) {
    report('accounting', `${kind} was never full: ${facts}`)
  }
  if (full > 0 && app && others.length === 0) {
    checkPriority(report, vendor, app)
  }
}

/** Every entry is stored, or reported as dropped, and stored twice only in doubt. */
export const checkVendor = (
  report: Report,
  vendor: Vendor,
  handed: string[],
  apps: App[]
): void => {
  const { acked, dropped, kind, stored, unsure } = vendor
  const known = new Set(handed)
  const redacts = apps.every(app => app.plan.autoRedact)
  for (const text of vendor.texts) {
    checkText(report, kind, text, redacts)
  }
  for (const [key, times] of stored) {
    if (!known.has(key)) {
      report('mixed', `${kind} stored ${key}, which was not logged so`)
    } else if (times > 1 + (unsure.get(key) ?? 0)) {
      report('dup-line', `${kind} stored ${key} ${times} times`)
    }
  }
  const lost = handed.filter(key => !acked.has(key))
  const { closed = 0 } = dropped
  const failures = dropped['send-failed'] ?? 0
  const full = dropped['queue-full'] ?? 0
  const facts = `${handed.length} logged, ${lost.length} not delivered, dropped ${JSON.stringify(dropped)}`
  if (lost.length > closed + failures + full) {
    report(
      'accounting',
      `${kind} lost entries silently: ${facts}, first ${lost[0]}`
    )
  }
  // A split counts the whole batch, and issues have a queue of their own.
  if (!vendor.sawSplit && kind !== 'sentry') {
    checkCounts(report, vendor, { facts, handed, lost }, apps)
  }
}

const RECORD = /^(?:\{.*\}|\d{4}-\S+ [A-Z]+ [A-Z]+ .*ms.*)$/u
const isWhole = (line: string): boolean => {
  if (!line.startsWith('{')) {
    return RECORD.test(line)
  }
  try {
    JSON.parse(line)
    return true
  } catch {
    return false
  }
}

/** What an earlier process logged. */
export const OLD = 'old '

/** Every line of a log and of its archives; a torn one has no key. */
const contentOf = (name: string): Buffer => {
  const data = disk.files.get(name)?.data ?? Buffer.alloc(0)
  return name.endsWith('.gz') ? gunzipSync(data) : data
}

/** Bytes that were in a file when its last line was written. */
const sizeBeforeLast = (name: string): number =>
  contentOf(name).subarray(0, -1).lastIndexOf('\n') + 1

const readBack = (report: Report, names: string[]): Got[] =>
  names.flatMap(name => {
    let text = ''
    try {
      text = contentOf(name).toString()
    } catch (error) {
      report('rotation', `${name} is no whole archive: ${String(error)}`)
    }
    return text
      .split(/[\n\u0085\u2028\u2029]/u)
      .filter(line => line !== '' && !/^(?:old )*(?:old?|o)?o?$/u.test(line))
      .map(line => ({
        key: isWhole(line) && !disk.cuts.has(line) ? keyOf(line) : '',
        text: line
      }))
  })

/** Which archives `maxFiles` left, against the order they were made in. */
const checkArchives = (
  report: Report,
  renamed: string[],
  kept: string[],
  least: number,
  { isAlone, isSkewed }: { isAlone: boolean; isSkewed: boolean }
): void => {
  const facts = `${kept.length} of ${renamed.length} archives kept, with maxFiles ${least}`
  const tooFew = kept.length < Math.min(renamed.length, least)
  if (tooFew || (isAlone && kept.length > least)) {
    report('rotation', facts)
  }
  const newest = renamed.at(-1)
  if (newest !== undefined && !kept.includes(newest)) {
    report('rotation', `the newest archive ${newest} was deleted`)
  }
  const first = renamed.findIndex(name => kept.includes(name))
  const gone = renamed.find(
    (name, index) => index > first && !kept.includes(name)
  )
  if (gone && !isSkewed) {
    report('rotation', `${gone} was deleted and an older one kept`)
  }
}

/** Reads every log file back and compares it with what its apps logged. */
const checkOneFile = (
  report: Report,
  live: string,
  apps: App[],
  plan: Plan,
  isDirect: (line: Line) => boolean
): void => {
  const names = [...disk.files.keys()].filter(name => name.startsWith(live))
  const archives = names.filter(name => name !== live)
  const rotations = apps.map(app => app.plan.rotation)
  const lines = readBack(report, names)
  const got = lines.filter(({ key }) => key !== '')
  const torn = lines.length - got.length
  if (torn > disk.struck) {
    report('rotation', `${live} holds ${torn} torn lines`)
  }
  const missing = apps.flatMap(app =>
    checkSink(report, `file ${live}`, app, ownOf(app, got), false, isDirect)
  )
  const unwritten = apps
    .flatMap(app => app.errors)
    .filter(
      ({ error, sink }) =>
        // A handle that fails to close is reported too, and loses no line.
        sink === 'file' && !String(error).includes('simulated close failure')
    ).length
  const limits = rotations.flatMap(one => one?.maxFiles ?? [])
  // A full disk can take all of a line but its newline, which reads as whole.
  const extra = unwritten - missing.length
  if (limits.length === 0 && (extra < 0 || extra > disk.bare)) {
    report(
      extra < 0 ? 'lost-line' : 'accounting',
      `${live} misses ${missing.length} lines and ${unwritten} were reported, first ${missing[0]}`
    )
  }
  if (disk.struck > 0) {
    return
  }
  if (limits.length > 0) {
    checkArchives(
      report,
      disk.renamed.filter(name => name.startsWith(live)),
      archives.map(name => name.replace(/\.gz$/u, '')),
      Math.min(...limits),
      {
        isAlone: apps.length === 1,
        isSkewed: plan.ops.some(({ op }) => op === 'skew')
      }
    )
  }
  const [app] = apps
  const maxSize = app?.plan.rotation?.maxSize
  if (maxSize !== undefined && apps.length === 1) {
    const large = names.find(name => sizeBeforeLast(name) > maxSize)
    if (large) {
      report('rotation', `${large} went on after its ${maxSize} bytes`)
    }
  }
  const raw = archives.find(name => !name.endsWith('.gz'))
  if (raw && rotations.every(one => one?.compress)) {
    report('rotation', `${raw} was not compressed`)
  }
}

export const checkFile = (
  report: Report,
  apps: App[],
  plan: Plan,
  isDirect: (line: Line) => boolean
): void => {
  if (plan.oneFile) {
    checkOneFile(report, '/gauntlet/logs/app.log', apps, plan, isDirect)
  } else {
    for (const [index, app] of apps.entries()) {
      checkOneFile(
        report,
        `/gauntlet/logs/app${index}.log`,
        [app],
        plan,
        isDirect
      )
    }
  }
  if (disk.open > 0) {
    report('handle-leak', `${disk.open} log files are still open`)
  }
}
