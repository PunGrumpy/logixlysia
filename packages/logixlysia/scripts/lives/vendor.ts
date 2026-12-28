import { once } from 'node:events'
import { createServer } from 'node:http'
import type { ServerResponse } from 'node:http'
import { gunzipSync } from 'bun'
import { SECRET } from './plan'
import type { Config, Json } from './plan'

/** Names a line in any format. With a secret or two requests, it is nobody's. */
export const keyOf = (text: string): string => {
  const tokens = new Set(text.match(/s\d+l\d+i\d+e/gu))
  const tag = /~(?<tag>\w)~/u.exec(text)?.groups?.tag
  const hook = /WebSocket (?<hook>\w+)/u.exec(text)?.groups?.hook
  const leak = text.includes(SECRET) ? `leaks ${text}` : ''
  const job = text.includes('/job-') ? 'J' : ''
  return `${[...tokens].join('+')}${tag ?? hook ?? job}${leak}`
}
export const newSink = ({ name, replies }: Config['adapters'][number]) => ({
  again: [] as string[],
  /** Whether the logger gives up so soon that no answer is sure to be read. */
  brief: replies.some(reply => /hang|unread/u.test(reply)),
  calls: 0,
  most: 0,
  name,
  refused: new Set<string>(),
  replies,
  stored: [] as { json: Json; key: string; text: string }[],
  tries: new Map<string, number>()
})
export const sinks = new Map<string, ReturnType<typeof newSink>>()
const entriesOf = (name: string, body: string): Json[] => {
  const rows = body.split('\n').map(row => JSON.parse(row))
  const [{ batch, resourceLogs, streams }] = rows
  const lists: Record<string, Json[]> = {
    clickhouse: rows,
    loki: streams?.flatMap(({ values }: Json) => values),
    posthog: batch,
    // A 5xx line makes an event as well; the log item is the line itself.
    sentry: rows.flatMap(({ items }) => items ?? [])
  }
  return lists[name] ?? resourceLogs?.[0].scopeLogs[0].logRecords ?? rows[0]
}
const OTLP = new Set(['hyperdx', 'otlp', 'posthoglogs'])
const COUNTS = new Set([...OTLP, 'axiom', 'http'])
const answer = async (
  sink: ReturnType<typeof newSink>,
  body: string,
  response: ServerResponse
) => {
  const { name, refused, replies, stored, tries } = sink
  const entries = entriesOf(name, body).map(json => {
    const text = JSON.stringify(json)
    return { json, key: keyOf(text), text }
  })
  const reply = replies[sink.calls % replies.length]
  sink.calls += entries.length > 0 ? 1 : 0
  sink.most = Math.max(sink.most, entries.length)
  for (const { key, text } of entries) {
    tries.set(text, (tries.get(text) ?? 0) + 1)
    if (refused.has(text)) {
      sink.again.push(key)
    }
  }
  const status = entries.length > 0 ? Number(reply) : 0
  if (status > 0) {
    if (status < 401 || (status === 500 && OTLP.has(name))) {
      entries.map(({ text }) => refused.add(text))
    }
    response.writeHead(status, { location: '/moved', 'retry-after': '0' })
    response.end()
    return
  }
  await Bun.sleep(reply === 'slow' ? 25 : 0)
  const lost = reply === 'part' && COUNTS.has(name) ? 1 : 0
  stored.push(...(reply === 'refuse' ? [] : entries.slice(lost)))
  entries.slice(0, lost).map(({ text }) => refused.add(text))
  if (reply === 'refuse' || reply === 'unread') {
    response.socket?.destroy()
  } else if (reply !== 'hang') {
    response.setHeader('content-type', 'application/json')
    const partialSuccess = { rejectedLogRecords: lost }
    response.end(JSON.stringify({ failed: lost, partialSuccess }))
  }
}
const server = createServer(async (request, response) => {
  // Nothing comes of a request the logger gave up.
  const chunks = await Array.fromAsync(request).catch(() => [])
  const sent = Buffer.concat(chunks as Buffer[])
  const zipped = request.headers['content-encoding'] === 'gzip'
  const sink = sinks.get(/s\d+\/\d+\/\d+/u.exec(`${request.url}`)?.[0] ?? '')
  if (sink && sent.length > 0) {
    const body = zipped ? Buffer.from(gunzipSync(sent)) : sent
    await answer(sink, String(body), response)
  } else {
    response.end('{}')
  }
})
// It never hangs up first. A stall would make that a failed request.
server.keepAliveTimeout = 0
await once(server.listen(0, '127.0.0.1'), 'listening')
const { port } = server.address() as { port: number }
export const vendorUrl = `http://127.0.0.1:${port}`
