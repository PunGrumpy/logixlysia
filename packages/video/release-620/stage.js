const VIEW_W = 1920
const VIEW_H = 1080
const ROW_GAP = 0.3
const FOREVER = 99
const START = -9

const GREEN = '#99ffe4'
const RED = '#ff8080'
const YELLOW = '#ffc799'

const clamp01 = value => Math.min(1, Math.max(0, value))
const progress = (t, from, to) => clamp01((t - from) / (to - from))
const easeInOut = p => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2)
const easeOut = p => 1 - (1 - p) ** 3
const ramp = (t, at, length = ROW_GAP) =>
  easeInOut(progress(t, at, at + length))
const envelope = (t, from, to, length = 0.2) =>
  ramp(t, from - length, length) * (1 - ramp(t, to, length))
const shown = (t, windows) =>
  windows.reduce(
    (sum, [from, to, length = 0.35]) =>
      sum + ramp(t, from, length) * (1 - ramp(t, to, length)),
    0
  )
const mix = (color, percent) =>
  `color-mix(in oklab, ${color} ${Math.round(percent * 100)}%, transparent)`

const escapeHtml = text =>
  text.replaceAll(/[&<>"]/gu, ch => `&#${ch.codePointAt(0)};`)
const str = text => `<span class="text-[#99ffe4]">${escapeHtml(text)}</span>`
const muted = text => `<span class="text-panel-muted">${text}</span>`

const style = document.createElement('style')
style.textContent = `
*, *::before, *::after { transition: none !important; animation: none !important; }
html { overflow: hidden !important; }
[data-live-scroll]::after { opacity: 0 !important; }
`
document.head.append(style)

const { body } = document
const live = document.querySelector('[data-live]')
const config = live.querySelector(':scope > div')
const out = live.querySelector('[data-live-out]')
const count = live.querySelector('[data-live-count]')
const preset = live.querySelector('[data-live-preset]')
const presetLabel = live.querySelector('[data-live-preset-label]')
const badgeLink = document.querySelector('section a')
const badge = badgeLink.querySelector('span')
const badgeArrow = badgeLink.querySelector('span:last-child')
const copyButton = document.querySelector('[data-copy] button')
const [copyIcon, checkIcon] = copyButton.querySelector('span.relative').children

const rectOf = element => {
  const { x, y, width, height } = element.getBoundingClientRect()
  return { height, width, x, y }
}
const terminal = rectOf(live)

const element = (tag, className, html) => {
  const node = document.createElement(tag)
  node.className = className
  node.innerHTML = html
  return node
}

const TOGGLE =
  'group/t block w-full min-w-max cursor-pointer whitespace-pre rounded-sm px-2 text-left text-panel-muted aria-pressed:text-panel-foreground'
const LINE = 'flex w-max items-center gap-3 whitespace-pre'

const codeRow = (indent, html) => {
  const row = element('div', 'px-2 text-panel-muted whitespace-pre', html)
  row.style.paddingLeft = `${indent}px`
  return row
}
const toggleRow = (indent, html) => {
  const row = element(
    'button',
    TOGGLE,
    `<span style="padding-left:${indent - 8}px"><span data-comment>// </span>${html}</span>`
  )
  row.type = 'button'
  row.ariaPressed = 'false'
  return row
}

const [
  rowOpen,
  ,
  rowConfig,
  rowService,
  rowExclude,
  rowSampling,
  rowConfigClose,
  rowClose
] = config.children

const rowAiImport = codeRow(
  8,
  `import { aiTelemetry } from ${str("'logixlysia/ai'")}`
)
const rowVercelImport = codeRow(
  8,
  `import { waitUntil } from ${str("'@vercel/functions'")}`
)
const rowStream = codeRow(8, 'streamText({')
const rowModel = codeRow(24, `model: ${str("'anthropic/claude-sonnet-5-5'")},`)
const rowTools = codeRow(
  24,
  'tools: { searchOrders, lookupInvoice, refundOrder },'
)
const rowTelemetry = toggleRow(
  24,
  'telemetry: { integrations: [aiTelemetry(log)] },'
)
const rowStreamClose = codeRow(8, '})')
const rowWaitUntil = codeRow(40, 'waitUntil,')

config.prepend(
  rowAiImport,
  rowVercelImport,
  rowStream,
  rowModel,
  rowTools,
  rowTelemetry,
  rowStreamClose
)
rowService.after(rowWaitUntil)

const BEAT_AI = [3.6, 12.1]
const LOGIX = [
  [START, 3.6],
  [12.1, FOREVER]
]
const WAIT_GONE = 20.5

const configRows = [
  [rowAiImport, [BEAT_AI]],
  [rowVercelImport, [[18.5, WAIT_GONE]]],
  [rowStream, [BEAT_AI]],
  [rowModel, [BEAT_AI]],
  [rowTools, [BEAT_AI]],
  [rowTelemetry, [BEAT_AI]],
  [rowStreamClose, [BEAT_AI]],
  [rowOpen, LOGIX],
  [preset, LOGIX],
  [rowConfig, LOGIX],
  [rowService, LOGIX],
  [rowWaitUntil, [[18.5, WAIT_GONE]]],
  [rowExclude, [[START, 3.6]]],
  [rowSampling, [[START, 3.6]]],
  [rowConfigClose, LOGIX],
  [rowClose, LOGIX]
]

const fox = tone =>
  `<span class="rounded-sm ${tone === 'error' ? 'bg-[#ff8080]/20' : 'bg-[#99ffe4]/20'}"> 🦊 </span>`

const li = html => element('li', LINE, `<span data-line>${html}</span>`)

const originalLines = [...out.children]

const waitingLine = li(muted('Waiting for the first request…'))

const requestLine = li(
  [
    muted('10:24:41.302 [api-server] '),
    fox('info'),
    ' <span class="font-semibold text-[#a5d6ff]">POST</span>    ',
    '/support/chat ',
    '<span class="text-[#99ffe4]">200</span> ',
    '<span class="text-[#ff8080] font-semibold">2.84s</span>',
    ' <span class="text-[#ffc799]">⚡ slow</span>'
  ].join('')
)

const BAR_W = 96
const CROSS =
  '<span style="display:inline-block;width:1ch;text-align:center"><svg viewBox="0 0 10 10" width="8" height="8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M2 2l6 6M8 2l-6 6"/></svg></span>'
const tool = (glyph, name, ms, label, error) => {
  const width = Math.max(3, Math.round((ms / 1040) * BAR_W))
  const color = error ? RED : mix(GREEN, 0.6)
  const tail = error
    ? `<span class="text-[#ff8080]">${CROSS} ${escapeHtml(error)}</span>`
    : '<span class="text-[#99ffe4]">ok</span>'
  const durationTone =
    ms >= 1000 ? 'text-[#ff8080] font-semibold' : 'text-[#99ffe4]'
  const line = li(
    [
      muted(`  │   ${glyph} `),
      name.padEnd(15),
      `<span style="display:inline-block;width:${BAR_W}px;vertical-align:middle"><span data-bar="${width}" style="display:inline-block;height:9px;border-radius:2px;background:${color}"></span></span>`,
      ` <span class="${durationTone}">${label.padStart(5)}</span> `,
      tail
    ].join('')
  )
  return line
}

const refundLine = tool(
  '└─',
  'refundOrder',
  1040,
  '1.04s',
  'PaymentError: card expired'
)
const aiLines = [
  requestLine,
  li(`${muted('  ├─ ')}ai.model ${str('anthropic/claude-sonnet-5-5')}`),
  li(`${muted('  ├─ ')}ai.tools`),
  tool('├─', 'searchOrders', 182, '182ms'),
  tool('├─', 'lookupInvoice', 96, '96ms'),
  refundLine,
  li(
    `${muted('  └─ ')}ai.embeddingTokens <span class="text-[#a5d6ff]">1,536</span>`
  )
]

const secret = (key, clear) =>
  `<span data-secret="${key}" data-clear="${escapeHtml(clear)}" style="border-radius:2px"></span>`
const jsonLine = element(
  'li',
  'text-panel-muted',
  [
    '{"timestamp":"2026-11-12T10:24:47.302Z","level":"INFO","service":"api-server","message":"Payout to ',
    secret('iban', 'DE89 3704 0044 0532 0130 00'),
    ' queued, ref <span data-kept style="border-radius:2px">JP42K9X2M7QZ4H8R</span>","context":{"DBPassword":"',
    secret('db', 'pg_9f3kL2q7'),
    '","JWTSecret":"',
    secret('jwt', 'hs256-x8Vn4tQe2'),
    '","user[password]":"',
    secret('pw', 'hunter2'),
    '","hasPassword":<span data-kept style="border-radius:2px">true</span>}}'
  ]
    .join('')
    .replaceAll(',"', ',<wbr>"')
    .replaceAll(':{"', ':{<wbr>"')
)
jsonLine.style.whiteSpace = 'pre-wrap'
const MASKS = [
  ['iban', 14.2],
  ['db', 14.6],
  ['jwt', 15],
  ['pw', 15.4]
]
const KEPT_AT = 16

const flushLine = (json, buffered, flushed) => {
  const line = li(muted(escapeHtml(json)))
  const tag = element('span', 'text-xs', '')
  line.append(tag)
  return { buffered, flushed, line, tag }
}
const responseLine = li(
  muted(escapeHtml('{"level":"INFO","message":"POST /support/chat 200 2.84s"}'))
)
responseLine.append(
  element('span', 'text-panel-muted text-xs', 'response sent')
)
const lateLines = [
  flushLine(
    '{"level":"INFO","message":"ai call finished","outputTokens":412}',
    21.8,
    23
  ),
  flushLine(
    '{"level":"INFO","message":"refund queued","orderId":"ord_7Q2"}',
    22.2,
    23.3
  ),
  flushLine(
    '{"level":"ERROR","message":"PaymentError: card expired"}',
    22.6,
    23.6
  )
]
const frozenLine = li(muted('── function frozen ──'))

const fix = (version, html) =>
  li(
    [
      muted(`${version} [logixlysia] `),
      fox('info'),
      ' <span class="font-semibold text-[#99ffe4]">FIX</span>  ',
      html
    ].join('')
  )
const fixLines = [
  fix('6.20.0', 'OTLP retries only 408, 429, 502–504'),
  fix('6.20.1', 'Datadog errors without a stack reach Error Tracking'),
  fix('6.20.1', 'Datadog logs link to your commit'),
  fix('6.20.1', 'a redirect fails the batch at once'),
  fix(
    '6.20.2',
    'error logging in an outage <span class="text-[#ff8080]">138</span> → <span class="text-[#99ffe4]">34 ms</span>'
  ),
  fix('6.20.2', 'long Thai text no longer stalls the server')
]

out.append(
  waitingLine,
  ...aiLines,
  jsonLine,
  responseLine,
  ...lateLines.map(late => late.line),
  frozenLine,
  ...fixLines
)

const AI_OUT = 11.9
const logRows = [
  ...originalLines.map(line => [line, [[START, 3.5]]]),
  [waitingLine, [[4.1, 5.3, 0.25]]],
  ...aiLines.map((line, index) => [
    line,
    [[index === 0 ? 5.4 : 5.8 + (index - 1) * 0.3, AI_OUT]]
  ]),
  [jsonLine, [[13.3, 18.4]]],
  [responseLine, [[21.2, 25.3]]],
  ...lateLines.map(late => [late.line, [[late.buffered, 25.3]]]),
  [frozenLine, [[24, 25.3]]],
  ...fixLines.map((line, index) => [line, [[25.8 + index * 0.3, FOREVER]]])
]

const STATUS = [
  [START, '6 of 6 requests written'],
  [4.1, 'No requests yet'],
  [7.7, '3 tool runs recorded · tool inputs and outputs are never recorded'],
  [12.4, 'No requests yet'],
  [13.35, "preset 'prod' · autoRedact on · JSON lines"],
  [KEPT_AT, '4 values masked · ref and hasPassword kept'],
  [18.8, 'on Vercel · waitUntil passed by hand'],
  [20.7, 'on Vercel · waitUntil found by itself'],
  [23.7, 'on Vercel · 3 of 3 lines flushed before freeze'],
  [25.9, '39 fixes from 6.20.0 to 6.20.2']
]

const fit = (node, k) => {
  if (k <= 0) {
    node.style.display = 'none'
    return
  }
  node.style.display = ''
  node.style.overflow = 'hidden'
  node.style.alignItems = k < 1 ? 'flex-start' : ''
  node.style.height = ''
  node.style.opacity = String(clamp01(k * 2 - 1))
  if (k < 1) {
    node.style.height = `${k * node.scrollHeight}px`
  }
}

const press = (row, t, at, comment = true) => {
  const pressed = t >= at
  row.ariaPressed = String(pressed)
  const commentMark = row.querySelector('[data-comment]')
  if (commentMark && comment) {
    commentMark.style.display = pressed ? 'none' : ''
  }
  row.style.backgroundColor = mix(
    'var(--lx-panel-hover)',
    envelope(t, at - 0.05, at + 0.8, 0.15)
  )
}

const PRESET_AT = 12.9
const TELEMETRY_AT = 4.7
const WAIT_PRESS = 19.7
const WAIT_STRIKE = 20

const applyConfig = t => {
  for (const [row, windows] of configRows) {
    fit(row, shown(t, windows))
  }
  press(rowTelemetry, t, TELEMETRY_AT)
  press(preset, t, PRESET_AT)
  presetLabel.textContent = t >= PRESET_AT ? "'prod'" : "'dev'"
  for (const row of [rowVercelImport, rowWaitUntil]) {
    row.style.backgroundColor = mix(
      'var(--lx-panel-hover)',
      envelope(t, WAIT_PRESS, WAIT_GONE, 0.15)
    )
    row.classList.toggle('line-through', t >= WAIT_STRIKE)
    const dim = 1 - 0.7 * ramp(t, WAIT_STRIKE, 0.25)
    row.style.opacity = String(Number(row.style.opacity || 1) * dim)
  }
}

const applySecrets = t => {
  for (const [key, at] of MASKS) {
    const node = jsonLine.querySelector(`[data-secret="${key}"]`)
    const masked = t >= at
    node.textContent = masked ? '[REDACTED]' : node.dataset.clear
    node.style.color = masked ? RED : 'var(--lx-panel-foreground)'
    const flash = masked
      ? 1 - progress(t, at + 0.1, at + 0.7)
      : progress(t, at - 0.3, at)
    node.style.backgroundColor = mix(RED, 0.28 * flash)
  }
  const kept = ramp(t, KEPT_AT, 0.3)
  for (const node of jsonLine.querySelectorAll('[data-kept]')) {
    node.style.color = kept > 0 ? GREEN : ''
    node.style.backgroundColor = mix(GREEN, 0.18 * kept)
  }
}

const applyLog = t => {
  for (const [line, windows] of logRows) {
    fit(line, shown(t, windows))
  }
  for (const bar of out.querySelectorAll('[data-bar]')) {
    const appear = aiLines.indexOf(bar.closest('li'))
    const from = 5.8 + (appear - 1) * 0.3 + 0.15
    bar.style.width = `${Number(bar.dataset.bar) * easeOut(progress(t, from, from + 0.7))}px`
  }
  refundLine.style.backgroundColor = mix(RED, 0.12 * envelope(t, 7.2, 8.6, 0.3))
  applySecrets(t)
  for (const late of lateLines) {
    const flushed = t >= late.flushed
    late.tag.textContent = flushed ? 'flushed' : 'buffered'
    late.tag.style.color = flushed ? GREEN : YELLOW
  }
  out.scrollTop = 0
  out.scrollLeft = 0
}

const applyStatus = t => {
  const [, text] = STATUS.findLast(([at]) => at <= t) ?? STATUS[0]
  count.textContent = text
  const dip = STATUS.slice(1).reduce(
    (value, [at]) => value * clamp01(Math.abs(t - at) / 0.18),
    1
  )
  count.style.opacity = String(dip)
}

const applyBadge = t => {
  const glow = envelope(t, 0.5, 2.2, 0.35)
  badgeLink.style.color = glow > 0 ? 'rgb(20, 20, 18)' : ''
  badgeArrow.style.transform = `translateX(${2 * glow}px)`
  badge.style.boxShadow = `0 0 0 ${4 * glow}px ${mix('var(--lx-signal)', 0.55 * glow)}`
}

const applyCopy = t => {
  const down = envelope(t, 32.7, 32.85, 0.1)
  copyButton.style.transform = `scale(${1 - 0.03 * down})`
  const done = easeOut(progress(t, 32.85, 33.1))
  copyIcon.style.opacity = String(1 - done)
  copyIcon.style.scale = String(1 - 0.5 * done)
  checkIcon.style.opacity = String(done)
  checkIcon.style.scale = String(0.5 + 0.5 * done)
}

const WIDE = { s: 1.4, x: VIEW_W / 2, y: VIEW_H / 2 / 1.4 }
const ZOOM_S = VIEW_H / (terminal.height + 5)
const range = document.createRange()
range.selectNodeContents(document.querySelector('section p'))
const textRight = range.getBoundingClientRect().right
const ZOOM = {
  s: ZOOM_S,
  x: Math.max(
    terminal.x + terminal.width / 2,
    textRight + 4 + VIEW_W / 2 / ZOOM_S
  ),
  y: terminal.y + terminal.height / 2
}
const MOVES = [
  [1, 4, WIDE, ZOOM],
  [30, 32.4, ZOOM, WIDE]
]

const cameraAt = t => {
  const move = MOVES.findLast(([from]) => from <= t)
  if (!move) {
    return WIDE
  }
  const [from, to, a, b] = move
  const e = easeInOut(progress(t, from, to))
  return {
    s: a.s * (b.s / a.s) ** e,
    x: a.x + (b.x - a.x) * e,
    y: a.y + (b.y - a.y) * e
  }
}

const applyCamera = t => {
  const { s, x, y } = cameraAt(t)
  body.style.transformOrigin = '0 0'
  body.style.transform = `translate(${VIEW_W / 2 - x * s}px, ${VIEW_H / 2 - y * s}px) scale(${s})`
}

const nextFrame = () => {
  const { promise, resolve } = Promise.withResolvers()
  requestAnimationFrame(() => resolve())
  return promise
}

window.__duration = 34.5
window.__seek = async t => {
  body.style.transform = 'none'
  await nextFrame()
  applyConfig(t)
  applyLog(t)
  applyStatus(t)
  applyBadge(t)
  applyCopy(t)
  applyCamera(t)
  await document.fonts.ready
  await nextFrame()
  await nextFrame()
}
