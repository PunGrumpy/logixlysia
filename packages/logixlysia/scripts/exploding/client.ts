// Sends rounds of failing requests at once, each on a connection of its own.
// Plain sockets, because `fetch` costs more CPU than the server under test.
// argv: <port> <rounds that are not measured> <rounds that are>
import { CONCURRENCY, KINDS, times } from './plan'
import type { ClientReport } from './plan'

const [port = 0, warmup = 0, measured = 0] = process.argv.slice(2).map(Number)

const SIGNUP = JSON.stringify({
  age: 7,
  email: 'someone@example.com',
  password: 'hunter2'
})
const requestText = (index: number): string => {
  const { method, name } = KINDS[index % KINDS.length] as (typeof KINDS)[number]
  const lines = [
    `${method} /${name}/${index}?page=2 HTTP/1.1`,
    `host: api.example.com:${port}`,
    'accept: application/json',
    'authorization: Bearer 0123456789abcdef0123456789abcdef',
    'user-agent: Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0.0.0'
  ]
  return method === 'POST'
    ? [
        ...lines,
        'content-type: application/json',
        `content-length: ${SIGNUP.length}`,
        '',
        SIGNUP
      ].join('\r\n')
    : [...lines, '', ''].join('\r\n')
}

const bodies: Record<string, Set<string>> = {}
const counts: Record<string, number> = {}
const latencies: number[] = []
let isMeasuring = false
let sent = 0
let open = 0
let round = Promise.withResolvers<null>()

interface Connection {
  buffered: string
  index: number
  startedAt: number
}

const count = (index: number, head: string, body: string): void => {
  const { name } = KINDS[index % KINDS.length] as (typeof KINDS)[number]
  const key = `${name} ${head.slice(9, 12)}`
  counts[key] = (counts[key] ?? 0) + 1
  bodies[name] ??= new Set()
  if (bodies[name].size < 3) {
    bodies[name].add(body.replaceAll(String(index), '#'))
  }
}

const read = (connection: Connection, chunk: Buffer): void => {
  connection.buffered += chunk.toString('latin1')
  const { buffered, index, startedAt } = connection
  const end = buffered.indexOf('\r\n\r\n')
  const head = buffered.slice(0, end)
  const length = /content-length: (?<length>\d+)/iu.exec(head)?.groups?.length
  if (end === -1) {
    return
  }
  if (length === undefined) {
    throw new Error(`an answer has no length:\n${head}`)
  }
  const body = buffered.slice(end + 4)
  if (body.length < Number(length)) {
    return
  }
  if (isMeasuring) {
    latencies.push(performance.now() - startedAt)
    count(index, head, body)
  }
  connection.buffered = ''
  open -= 1
  if (open === 0) {
    round.resolve(null)
  }
}

const sockets = await Promise.all(
  Array.from({ length: CONCURRENCY }, () =>
    Bun.connect<Connection>({
      hostname: '127.0.0.1',
      port,
      socket: {
        close: () => {
          round.reject(new Error('the server closed a connection'))
        },
        data: ({ data }, chunk) => read(data, chunk),
        open: socket => {
          socket.data = { buffered: '', index: 0, startedAt: 0 }
        }
      }
    })
  )
)

const playRound = async (): Promise<void> => {
  round = Promise.withResolvers()
  open = sockets.length
  for (const socket of sockets) {
    sent += 1
    const index = sent
    const text = requestText(index)
    socket.data = { buffered: '', index, startedAt: performance.now() }
    if (socket.write(text) !== text.length) {
      throw new Error('a request did not fit the socket')
    }
  }
  await round.promise
}

process.on('message', async message => {
  if (message === 'stop') {
    process.exit(0)
  }
  isMeasuring = true
  const cpu = process.cpuUsage()
  const startedAt = performance.now()
  await times(measured, playRound)
  const wallMicros = (performance.now() - startedAt) * 1000
  const { system, user } = process.cpuUsage(cpu)
  const report: ClientReport = {
    bodies: Object.fromEntries(
      Object.entries(bodies).map(([name, set]) => [name, [...set]])
    ),
    counts,
    cpuMicros: system + user,
    latencies,
    wallMicros
  }
  process.send?.(report)
})
await times(warmup, playRound)
process.send?.('warm')
