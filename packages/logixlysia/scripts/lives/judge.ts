import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { gunzipSync } from 'bun'
import { rank } from './model'
import { safe } from './plan'
import type { Json, Life } from './plan'
import { keyOf, newSink, sinks } from './vendor'

const read = (json: Json, text: string) => {
  const { context, durationMs: ms, error, level, request, status } = json
  const { timestamp: time } = json
  const path = String(request?.url).replace(/^\w+:\/\/[^/]+/u, '')
  const { pad, x, ...fields } = context ?? {}
  const { method } = request ?? {}
  const facts = { error, fields, level, method, ms, path, status, time }
  return { facts, json, key: keyOf(text), text }
}
export type Line = ReturnType<typeof read>
export const parse = (text: string) => safe(() => read(JSON.parse(text), text))
const keysOf = (lines: { key: string }[]) => lines.map(({ key }) => key)
export const lacking = (all: string[], held: string[]): string[] => {
  const left = Map.groupBy(held, key => key)
  return all.filter(key => !left.get(key)?.pop())
}
/** The log files in the order they were made: by age, then by `hrtime`. */
const readLogs = (dir: string) => {
  const all = existsSync(dir) ? readdirSync(dir) : []
  const files = all.map(name => {
    const raw = name.replace(/\.gz$/u, '')
    const { mtimeMs, size } = statSync(`${dir}/${name}`)
    const bytes = readFileSync(`${dir}/${name}`)
    const text = safe(() => (name === raw ? bytes : gunzipSync(bytes)))
    const at = name === 'app.log' ? Infinity : mtimeMs
    const nth = Number(raw.split('-').at(-1))
    return { at, name, nth, raw, size, text: Buffer.from(text ?? 'bad gzip') }
  })
  // An archive beside its source is one a kill left unfinished.
  return files
    .filter(({ name, raw }) => name === raw || !all.includes(raw))
    .toSorted((a, b) => a.at - b.at || a.nth - b.nth)
}
/** One log directory, over all the processes that write to it. */
export const newHistory = (dir: string, seed: number) => ({
  dir,
  failures: [] as { detail: string; invariant: string }[],
  /** How many lines a full disk or this harness may have cut short. */
  fragments: 0,
  heard: [] as string[],
  kept: [] as string[],
  seed
})
type History = ReturnType<typeof newHistory>
export const begin = (history: History, life: Life, key: string) =>
  Object.assign(history, {
    answered: [] as { verify: () => void; want: Json[] }[],
    archives: readLogs(history.dir).map(({ raw }) => raw),
    config: life.config,
    key,
    life,
    lines: [] as Line[],
    /** How many lines there were when the last flush began. */
    mark: 0,
    removed: false,
    sinks: life.config.adapters.map((adapter, nth) => {
      const sink = newSink(adapter)
      sinks.set(`${key}/${nth}`, sink)
      return sink
    }),
    told: [] as Json[]
  })
export type Run = ReturnType<typeof begin>
/** Notes a failure unless `ok`. A list is what is wrong: it must be empty. */
export const check = (
  { failures }: History,
  ok: unknown,
  invariant: string,
  ...facts: unknown[]
) => {
  if (Array.isArray(ok) ? ok.length > 0 : !ok) {
    const detail = JSON.stringify([...facts, ok]).slice(0, 600)
    failures.push({ detail, invariant })
  }
}
export const tellings = (run: Run, kind: string, by?: unknown): Json[] =>
  run.told.filter(fact => fact[0] === kind && (by ?? fact[1]) === fact[1])
/** Whether a deadline had an adapter give up requests that may have arrived. */
const isCut = (run: Run): boolean =>
  tellings(run, 'error', 'shutdown').length > 0 ||
  run.life.phases.some(p => p.act === 'close' && p.timeoutMs === 0)
const isMessy = (row: number[]): boolean =>
  row.some((at, nth) => at < (row[nth - 1] ?? 0))
/** The files hold `must`, less what `onError` was told of or was rotated out. */
const checkFiles = (run: Run, when: string, must: Line[]): Line[] => {
  const { config, heard, kept } = run
  const files = readLogs(run.dir)
  // Splits where any reader might, so an unescaped separator breaks a line.
  const rows = files.flatMap(({ text }) =>
    `${text}`.split(/[\n\v\f\r\u0085\u2028\u2029]/u).filter(Boolean)
  )
  const held = rows.flatMap(row => parse(row) ?? [])
  const refused = tellings(run, 'error', 'file').length
  const cut = rows.filter(row => !parse(row))
  check(run, cut.length <= run.fragments + refused, 'fragment', when, cut)
  run.kept = keysOf(held)
  check(run, lacking(run.kept, heard), 'duplicate', when, 'in the files')
  const places = run.kept
    .map(key => heard.indexOf(key))
    .filter(at => at === heard.lastIndexOf(heard[at] ?? ''))
  check(run, !isMessy(places), 'order', when, 'the files', run.kept)
  const { compress, maxFiles } = config.rotate
  const archives = files.filter(({ at }) => at < Infinity)
  const full = typeof maxFiles === 'number' && archives.length >= maxFiles
  const oldest = full ? Math.min(...places) : 0
  const due = [...kept, ...lacking(keysOf(must), kept)]
  const isDue = (key: string): boolean => heard.indexOf(key) >= oldest
  const lost = lacking(due, run.kept).filter(isDue)
  const gone = lacking(kept, run.kept).filter(isDue)
  const told = lost.length <= refused && gone.length === 0
  check(run, run.removed || told, 'lost', when, lost, { full, refused })
  const made = archives.filter(({ raw }) => !run.archives.includes(raw))
  const right =
    (made.length === 0 || !full || archives.length === maxFiles) &&
    (!compress || made.every(({ name, raw }) => name !== raw))
  const quiet = must.length === 0 || refused > 0
  const names = files.map(({ name, size }) => `${name} ${size}`)
  check(run, quiet || right, 'rotation', when, names)
  return held
}
/** Each line a vendor was due is stored there or counted by `onDropped`. */
export const checkVendors = (run: Run, when: string, must: Line[], at = '') => {
  for (const [nth, sink] of run.sinks.entries()) {
    const { brief, name, refused, replies, stored, tries } = sink
    const least = rank(run.config.adapters[nth]?.minLevel)
    const due = must.filter(({ json }) => rank(json.level) >= least)
    const lost = lacking(keysOf(due), keysOf(stored))
    const told = tellings(run, 'drop', nth)
    const dropped = told.reduce((sum, fact) => sum + fact[2], 0)
    check(run, lost.length <= dropped, 'delivery', when, name, lost, told)
    // What a deadline or a short timeout gave up may have been stored, and a
    // batch split by a 413 counts whole when one half of it fails.
    const sure = at !== '' && !brief && !isCut(run)
    if (sure && !replies.includes('413')) {
      const short = [...tries].filter(
        ([text, count]) =>
          count <= run.config.queue.retries &&
          !refused.has(text) &&
          !stored.some(entry => entry.text === text)
      )
      check(run, short, 'retry', when, name)
      const exact = at === 'ended' || dropped <= lost.length
      check(run, exact, 'dropped', when, name, lost, told)
    }
    if (sure && at === 'gone') {
      const again = lacking(keysOf(stored), keysOf(run.lines))
      check(run, again, 'duplicate', when, name)
    }
  }
  return run.failures.length === 0
}
export const settle = (run: Run, when: string, whole = true): Line[] => {
  const must = whole ? run.lines.slice(0, run.mark) : []
  checkVendors(run, when, must, whole ? 'ended' : '')
  const late = tellings(run, 'late').flat().map(String).map(keyOf)
  check(run, lacking(keysOf(must), late), 'delivery', when, 'late transport')
  return checkFiles(run, when, must)
}
/** Every other sink against the console. */
export const checkSinks = (run: Run, files: Line[]): void => {
  const { maxConcurrentRequests, maxEntriesPerRequest } = run.config.queue
  const keys = keysOf(run.lines)
  const find = (key: string): number =>
    keys.indexOf(key) === keys.lastIndexOf(key) ? keys.indexOf(key) : -1
  const compare = ({ facts, key }: Line, where: string): void => {
    const real = run.lines[find(key)]?.facts ?? facts
    check(run, isDeepStrictEqual(facts, real), 'line', where, facts, real)
  }
  files.map(line => compare(line, 'the file'))
  for (const { again, brief, most, name, stored } of run.sinks) {
    check(run, brief || isCut(run) || again, 'retry', name)
    check(run, most <= maxEntriesPerRequest, 'batch', name, most)
    for (const { json, key, text } of stored) {
      const { status = '', timestamp = '' } = run.lines[find(key)]?.json ?? {}
      const ms = Date.parse(timestamp)
      const times = [timestamp, `${ms}`, `${ms / 1000}`]
      const timed = !timestamp || times.some(time => text.includes(time))
      check(run, timed, 'time', name, timestamp, text)
      check(run, text.includes(status), 'line', name, status, text)
      if (name === 'http') {
        compare(read({ ...json.meta, ...json }, text), name)
      }
    }
    const row = keysOf(stored).map(find)
    // Loki groups by level, and parallel requests overtake each other.
    const loose = maxConcurrentRequests > 1 || name === 'loki' || brief
    check(run, loose || !isMessy(row.filter(at => at >= 0)), 'order', name, row)
  }
}
/** The console lines of one request against the model. */
export const checkLine = (run: Run, want: Json, sent: Json) => {
  const { context, count, key, level, method, status } = want
  const lines = run.lines.filter(line => line.key === key)
  check(run, lines.length === count, 'lines', key, lines.length, 'of', count)
  for (const { facts } of lines) {
    const { fields, ms, path } = facts
    const is = [facts.level, facts.method, facts.status]
    const same = isDeepStrictEqual(is, [level, method, status])
    check(run, same, 'line', is, 'want', want)
    // An extra field is another request's, or an update that came too late.
    const names = Object.keys(fields).filter(name => /^[almo]$/u.test(name))
    const wrong = [...names, ...Object.keys(context)].filter(
      name => !isDeepStrictEqual(fields[name], context[name])
    )
    check(run, wrong, 'context', key, fields, 'want', context)
    const at = Date.parse(facts.time)
    const timed = at >= sent.from - 2 && at <= sent.to + 2
    check(run, timed, 'time', key, at, sent)
    if (/GET|PUT/u.test(method) && status) {
      const fits = ms >= sent.least - 1.5 && ms <= sent.most + 1.5
      check(run, fits, 'duration', key, ms, sent)
      check(run, path === sent.path, 'line', path, 'want', sent.path)
    }
  }
}
