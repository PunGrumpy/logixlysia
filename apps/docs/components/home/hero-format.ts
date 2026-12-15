// How the hero terminal prints a request. It mirrors logixlysia's default
// format (packages/logixlysia/src/logger/create-logger.ts) without importing
// it, because that module pulls Node and Elysia into the browser bundle.
// scripts/hero-format.test.ts checks the copies against the package.
import type { HeroRequest } from './hero-requests'

export type HeroLevel = 'ERROR' | 'INFO' | 'WARNING'

export const METHOD_PAD = 7
export const SLOW_MS = 500
export const VERY_SLOW_MS = 1000

export const levelForStatus = (status: number): HeroLevel => {
  if (status >= 500) {
    return 'ERROR'
  }
  if (status >= 400) {
    return 'WARNING'
  }
  return 'INFO'
}

export const formatDuration = (ms: number): string => {
  if (ms >= 1000) {
    const sec = ms / 1000
    if (sec >= 10) {
      return `${Math.round(sec)}s`
    }
    const oneDecimal = sec.toFixed(1)
    return oneDecimal.endsWith('.0') ? `${Math.round(sec)}s` : `${oneDecimal}s`
  }
  if (ms > 0 && ms < 1) {
    return `${ms.toFixed(2)}ms`
  }
  return `${Math.round(ms)}ms`
}

// chalk's colors in their dark-terminal tones; the panel is dark in both
// themes. Bright variants get a lighter tint of the same hue.
const tone = {
  blue: 'text-[#a5d6ff]',
  cyan: 'text-[#a5f3fc]',
  cyanBright: 'text-[#cffafe]',
  green: 'text-[#99ffe4]',
  greenBright: 'text-[#ccfff1]',
  magenta: 'text-[#f0b3ff]',
  muted: 'text-panel-muted',
  red: 'text-[#ff8080]',
  white: 'text-panel-foreground',
  yellow: 'text-[#ffc799]',
  yellowBright: 'text-[#ffe3c7]'
}

const METHOD_TONES: Record<string, string> = {
  CONNECT: tone.cyanBright,
  DELETE: tone.red,
  GET: tone.green,
  HEAD: tone.greenBright,
  OPTIONS: tone.cyan,
  PATCH: tone.yellowBright,
  POST: tone.blue,
  PUT: tone.yellow,
  TRACE: tone.magenta
}

const FOX_TONES: Record<HeroLevel, string> = {
  ERROR: 'bg-[#ff8080]/20',
  INFO: 'bg-[#99ffe4]/20',
  WARNING: 'bg-[#ffc799]/20'
}

const statusTone = (status: number): string => {
  if (status >= 500) {
    return tone.red
  }
  if (status >= 400) {
    return tone.yellow
  }
  if (status >= 300) {
    return tone.cyan
  }
  if (status >= 200) {
    return tone.green
  }
  return tone.muted
}

const durationTone = (ms: number): string => {
  if (ms < SLOW_MS) {
    return tone.green
  }
  if (ms < VERY_SLOW_MS) {
    return tone.yellow
  }
  return `${tone.red} font-semibold`
}

export const escapeHtml = (text: string): string =>
  text.replaceAll(/[&<>"]/gu, ch => `&#${ch.codePointAt(0)};`)

export const prettyLine = (r: HeroRequest, service: string): string => {
  const level = levelForStatus(r.status)
  const method = r.method.toUpperCase()
  const prefix = service ? `[${escapeHtml(service)}] ` : ''
  const speed =
    r.durationMs >= VERY_SLOW_MS
      ? ` <span class="${tone.yellow}">⚡ slow</span>`
      : ''
  return [
    `<span class="${tone.muted}">${r.time} ${prefix}</span>`,
    `<span class="rounded-sm ${FOX_TONES[level]}"> 🦊 </span> `,
    `<span class="font-semibold ${METHOD_TONES[method] ?? tone.white}">${escapeHtml(method)}</span>`,
    `${' '.repeat(Math.max(0, METHOD_PAD - method.length))} `,
    `${escapeHtml(r.path)} `,
    `<span class="${statusTone(r.status)}">${r.status}</span> `,
    `<span class="${durationTone(r.durationMs)}">${formatDuration(r.durationMs)}</span>`,
    speed
  ].join('')
}

// The prod preset turns requestId on, which puts a UUID into each line's
// context; fixed ones keep the preview the same on every visit.
export const requestIdFor = (index: number): string =>
  `0193b2c4-5e6f-4a7b-8c9d-${String(index + 1).padStart(12, '0')}`

// The demo has no router: a number in its paths stands for an `:id`
// parameter, and a 404 matched no route, so its line has none.
const routeOf = (r: HeroRequest): string | undefined =>
  r.status === 404 ? undefined : r.path.replaceAll(/\/\d+(?=\/|$)/gu, '/:id')

export const jsonLine = (
  r: HeroRequest,
  date: string,
  service: string,
  requestId: string
): string =>
  `<span class="${tone.muted}">${escapeHtml(
    JSON.stringify({
      timestamp: `${date}T${r.time}Z`,
      level: levelForStatus(r.status),
      ...(service ? { service } : {}),
      message: '',
      request: {
        method: r.method.toUpperCase(),
        url: `http://localhost${r.path}`,
        route: routeOf(r)
      },
      status: r.status,
      durationMs: r.durationMs,
      context: { requestId }
    })
  )}</span>`

export type DropReason = '' | 'excluded' | 'sampled out'

export const dropReason = (
  r: HeroRequest,
  exclude: boolean,
  sampling: boolean
): DropReason => {
  if (exclude && r.path === '/health') {
    return 'excluded'
  }
  // Head sampling here thins INFO only; WARNING and ERROR are always kept.
  if (sampling && levelForStatus(r.status) === 'INFO' && !r.sampled) {
    return 'sampled out'
  }
  return ''
}

const plural = new Intl.PluralRules('en-US')

export const countLabel = (written: number, total: number): string => {
  if (total === 0) {
    return 'No requests yet'
  }
  const noun = plural.select(total) === 'one' ? 'request' : 'requests'
  return `${written} of ${total} ${noun} written`
}

export const EMPTY_LINE = `<span class="${tone.muted}">Waiting for the first request…</span>`
