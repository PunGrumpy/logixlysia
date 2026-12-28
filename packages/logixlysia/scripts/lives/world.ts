import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { isDeepStrictEqual } from 'node:util'
import { Elysia } from 'elysia'
import { mount } from './app'
import * as judge from './judge'
import type { Run } from './judge'
import { wants } from './model'
import { CREW, safe, SECRET } from './plan'
import type { Case, Era, Json, Life, Op } from './plan'
import { vendorUrl } from './vendor'

const { check, lacking, tellings } = judge
const home = fs.mkdtempSync(`${tmpdir()}/logixlysia-lives-`)
const remove = (dir: string): void => {
  safe(() => fs.chmodSync(dir, 0o700))
  fs.rmSync(dir, { force: true, recursive: true })
}
process.on('exit', () => {
  const stop = `chmod -R u+rwx ${home}; pkill -9 -P ${process.pid}`
  Bun.spawnSync(['sh', '-c', stop])
  remove(home)
})
process.on('SIGTERM', () => process.exit(1))
// Bundled once, so that a process starts in half the time.
const child = [`${import.meta.dir}/child.ts`]
await Bun.build({ entrypoints: child, outdir: home, target: 'bun' })
// The same app without the plugin gives the right answers.
const twinPorts = [false, true].map(aot => {
  const twin = mount(new Elysia({ aot }), mount(new Elysia({ aot })))
  return twin.listen({ hostname: '127.0.0.1', port: 0 }).server?.port
})
/** Polls for as many turns as it is given, however long those take. */
const until = async (
  done: () => unknown,
  turn: () => Promise<unknown>,
  turns: number
): Promise<void> => {
  if (!done() && turns > 0) {
    await turn()
    await until(done, turn, turns - 1)
  }
}
const HOP = /^(?:x-request-id|date|content-length|transfer-encoding)$/u
const visit = async (port: number, op: Op, path: string): Promise<Json> => {
  const { method, out } = op
  const leave = new AbortController()
  const url = `http://127.0.0.1:${port}${path}?token=${SECRET}`
  const body = method === 'PUT' ? 'sent' : undefined
  const headers = { 'x-op': JSON.stringify(op) }
  const how = { body, headers, method, signal: leave.signal }
  try {
    const response = await fetch(url, { ...how, redirect: 'manual' })
    const id = response.headers.get('x-request-id')?.split(', ').at(-1)
    const own = [...response.headers].filter(([name]) => !HOP.test(name))
    const seen = { headers: own, id, status: response.status }
    if (out === 'cut' && response.body) {
      const { value } = await response.body.getReader().read()
      leave.abort()
      return { ...seen, body: String(value) }
    }
    return { ...seen, body: await response.text().catch(() => 'broken') }
  } catch {
    // The process is dying.
  }
}
const answers = new Map<string, Promise<Json>>()
const ideal = (op: Op, aot: boolean, path: string): Promise<Json> => {
  const key = JSON.stringify([aot, op.method, op.out, op.route, op.status])
  const known = answers.get(key) ?? visit(twinPorts[+aot] ?? 0, op, path)
  answers.set(key, known)
  return known
}
const chat = async (port: number, path: string): Promise<Json> => {
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`)
  const { promise, resolve } = Promise.withResolvers<Json>()
  let served: Json
  socket.addEventListener('open', () => socket.send('ping'))
  socket.addEventListener('message', message => {
    served = { body: message.data }
    socket.close(1000)
  })
  socket.addEventListener('close', () => resolve(served))
  return await promise
}
const live = async (era: Era, index: number, runs: Run[]) => {
  const { after, death, faults } = era
  const server = Bun.spawn([process.execPath, `${home}/child.js`], {
    env: { ...process.env, NODE_ENV: 'production' },
    stdio: ['pipe', 'pipe', 'ignore']
  })
  const busy = new Set<Run>()
  const done: (() => void)[] = []
  let countdown = Infinity
  let dying = false
  let hung = false
  let quiet = 0
  let ringing: Promise<void> | undefined
  let skew = 0
  const hear = (row: string): void => {
    quiet = 0
    const isFact = row.startsWith('@')
    const [who, kind, by, ...rest] = isFact ? JSON.parse(row.slice(1)) : []
    for (const run of runs.filter((_, nth) => who === nth || who === -1)) {
      run.told.push([kind, by, ...rest])
      run.mark = kind === 'flushing' ? run.lines.length : run.mark
      check(run, !row.includes(SECRET), 'secret', row)
      check(run, kind !== 'crash', 'crash', row)
    }
    done[kind === 'done' ? by : -1]?.()
    const line = isFact ? undefined : judge.parse(row)
    const owner = line && runs.find(one => line.key.startsWith(`s${one.seed}l`))
    if (owner) {
      owner.lines.push(line)
      owner.heard.push(line.key)
      countdown -= 1
      if (countdown === 0) {
        server.kill(death as 'SIGINT')
      }
    }
  }
  const listen = async (): Promise<boolean> => {
    let rest = ''
    const texts = server.stdout.pipeThrough(new TextDecoderStream())
    for await (const text of texts) {
      const rows = (rest + text).split('\n')
      rest = rows.pop() ?? ''
      rows.map(hear)
    }
    return false
  }
  const listening = listen()
  const say = (order: Json): void => {
    server.stdin.write(`${JSON.stringify(order)}\n`)
    // It may be dead.
    safe(() => server.stdin.flush())
  }
  /** Has the child do something. Gives false if it died before it was done. */
  const order = (t: string, more: Json = {}): Promise<boolean> => {
    const { promise, resolve } = Promise.withResolvers<boolean>()
    quiet = 0
    say({ id: done.push(() => resolve(true)) - 1, t, ...more })
    return Promise.race([promise, listening])
  }
  const serve = async (run: Run, op: Op): Promise<void> => {
    const token = `s${run.seed}l${index}i${op.id}e`
    const from = Date.now() + skew
    const began = performance.now()
    const route = op.ws ? 'ws' : op.route
    const path = `/${route}/${token}${route === 'none' ? '/none' : ''}`
    const port = tellings(run, 'up')[0]?.[1]
    const seen = await (op.ws ? chat(port, path) : visit(port, op, path))
    // A process on its way out may cut an answer short.
    if (!seen || (dying && seen.body === 'broken')) {
      return
    }
    if (!op.ws) {
      const right = { ...(await ideal(op, run.config.aot, path)), id: seen.id }
      const same = seen.id && isDeepStrictEqual(seen, right)
      check(run, same, 'response', path, op.out, seen, 'should be', right)
    }
    const want = wants(op, token, run.config, seen)
    const verify = (): void => {
      const own = run.lines.filter(({ text }) => text.includes(token))
      const odd = own.filter(({ key }) => !want.some(one => one.key === key))
      check(run, odd, 'lines', 'nobody asked for')
      const least = route === 'x' ? op.wait : 0
      const most = performance.now() - began
      const sent = { from, least, most, path, to: Date.now() + skew }
      want.map(one => judge.checkLine(run, one, sent))
    }
    run.answered.push({ verify, want })
  }
  /** Waits for what the child does by itself, for so many turns of the child. */
  const wait = (run: Run, isDone: () => boolean): Promise<void> => {
    const port = tellings(run, 'bell')[0]?.[1]
    // Those that wait at once share a turn, so that they do not add to a load.
    const ring = async (): Promise<void> => {
      await fetch(`http://127.0.0.1:${port}`)
        .then(answer => answer.text())
        .catch(() => Bun.sleep(2))
      ringing = undefined
    }
    const turn = (): Promise<void> => (ringing ??= ring())
    return until(
      () => {
        quiet = 0
        return isDone() || run.failures.length > 0
      },
      turn,
      500
    )
  }
  /** What a tenant does once its clients have their answers. */
  const conclude = async (run: Run, { act, timeoutMs }: Life['phases'][0]) => {
    const { answered, heard, lines } = run
    const when = `process ${index} ${act}`
    const missing = (all = true): string[] => {
      const want = answered.flatMap(one => one.want)
      const due = want.filter(({ later }) => all || later)
      const keys = due.flatMap(one => [one.key, one.key].slice(0, one.count))
      return lacking(keys, heard)
    }
    // No flush can know of a line nobody logged yet.
    await wait(run, () => missing(act === 'timer').length === 0)
    check(run, missing(act === 'timer'), 'lines', when, 'never came')
    run.mark = lines.length
    const late = (): number => tellings(run, 'error', 'shutdown').length
    const known = late()
    if (act === 'flush' || act === 'close') {
      busy.add(run)
      const ended = await order(act, { timeoutMs, who: runs.indexOf(run) })
      busy.delete(run)
      if (ended && timeoutMs > 0 && late() === known) {
        check(run, missing(), 'flush', when, 'ended before')
        judge.settle(run, when)
      } else if (ended && timeoutMs > 0 && act === 'close') {
        judge.checkVendors(run, when, lines.slice(0, run.mark))
      }
    }
    if (act !== 'none' && run.config.queue.flushIntervalMs < 5) {
      await wait(run, () =>
        judge.checkVendors({ ...run, failures: [] }, when, lines)
      )
      judge.checkVendors(run, when, lines)
    }
    await wait(run, () => missing().length === 0)
    answered.splice(0).map(one => run.failures.length > 0 || one.verify())
  }
  const pass = async (nth: 0 | 1): Promise<void> => {
    const fault = faults[nth] as Era['faults'][0]
    await order('fault', { fault })
    skew = fault.t === 'clock' ? fault.ms : skew
    dying = nth > 0 && death.startsWith('SIG')
    countdown = dying ? Math.ceil((after * runs.length) / CREW) : Infinity
    const visits = runs.map(async run => {
      const phase = run.life.phases[nth] as Life['phases'][0]
      if (fault.t === 'removed') {
        run.removed = true
        remove(run.dir)
      }
      await Promise.all(phase.ops.map(op => serve(run, op)))
      await (dying || run.failures.length > 0 || conclude(run, phase))
    })
    await Promise.all(visits)
  }
  let ran = ''
  // Hung is one that runs and tells nothing. One that waits for a CPU is slow.
  const watch = setInterval(() => {
    const path = `/proc/${server.pid}/stat`
    const stat = safe(() => fs.readFileSync(path, 'utf-8').split(' '))
    const now = `${stat?.slice(13, 15)}`
    quiet += stat?.[2] === 'S' || now !== ran ? 1 : 0
    ran = now
    if (quiet === 100) {
      hung = true
      const all = busy.size > 0 ? [...busy] : runs
      all.map(run => check(run, false, 'hang', index, death))
      server.kill('SIGKILL')
    }
  }, 100)
  const tenants = runs.map(({ dir, key, life }) => ({ dir, key, life }))
  say({ death, tenants, vendor: vendorUrl })
  await until(
    () =>
      tellings(runs.at(-1) as Run, 'up')[0] ??
      (server.exitCode !== null || server.signalCode !== null),
    () => Bun.sleep(2),
    Infinity
  )
  await pass(0)
  await pass(1)
  if (death === 'idle') {
    server.stdin.end()
  } else if (death === 'exit') {
    await order(death)
  } else if (countdown > 0) {
    server.kill(death as 'SIGINT')
  }
  const code = await server.exited
  await listening
  clearInterval(watch)
  return { code, hung }
}
const autopsy = (run: Run, death: string, code: number): void => {
  const when = `after ${death}`
  const clean = /idle|SIGTERM/u.test(death)
  const ended = clean || death === 'exit'
  check(run, !ended || code === 0, 'exit', when, code)
  run.mark = death === 'idle' ? run.lines.length : run.mark
  const flushed = tellings(run, 'flushed').length > 0
  const inTime = flushed && tellings(run, 'error', 'shutdown').length === 0
  const whole = death === 'idle' || inTime
  // Any other end can cut a line short, or keep a full disk from being told.
  run.fragments += whole ? 0 : 1
  judge.checkSinks(run, judge.settle(run, when, whole))
  if (ended) {
    judge.checkVendors(run, when, run.lines, clean ? 'gone' : '')
  }
  run.fragments += tellings(run, 'error', 'file').length
}
export const execute = async (cases: Case[]) => {
  const base = fs.mkdtempSync(`${home}/run-`)
  const crew = cases.map(({ lives, seed }) => ({
    lives,
    run: judge.newHistory(`${base}/s${seed}`, seed)
  }))
  for await (const [index, era] of (cases[0]?.eras ?? []).entries()) {
    const runs = crew.map(({ lives, run }) => {
      const life = lives[index] as Life
      const state = life.config.dir
      fs.mkdirSync(run.dir, { recursive: true })
      fs.chmodSync(run.dir, state === 'readonly' ? 0o500 : 0o700)
      if (state === 'missing') {
        remove(run.dir)
        run.kept = []
      }
      return judge.begin(run, life, `s${run.seed}/${index}`)
    })
    const { code, hung } = await live(era, index, runs)
    if (hung) {
      break
    }
    runs.map(run => autopsy(run, era.death, code))
  }
  crew.map(({ run }) => remove(run.dir))
  remove(base)
  return crew.map(({ run }) => run.failures)
}
