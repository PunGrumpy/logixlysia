import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Elysia } from 'elysia'
import { snapshotMeta } from '../../src/adapters/shared'
import { logixlysia } from '../../src/index'
import type { Options } from '../../src/interfaces'
import { spyConsole } from '../_helpers/console'
import { seededRandom } from '../_helpers/seeded'
import type { Seeded } from '../_helpers/seeded'

const FREE_LENGTH = 16_384
const FREE_READS = 8000
const SEEDS = 200

type Config = NonNullable<Options['config']>

type Edges = readonly (readonly number[])[]

const upTo = (count: number): number[] =>
  Array.from({ length: count }, (_, index) => index)

const FAMILIES: Record<string, (random: Seeded) => Edges> = {
  doubled: random => {
    const levels = 12 + random.upTo(20)
    return upTo(levels).map(level =>
      level + 1 < levels ? [level + 1, level + 1] : []
    )
  },
  roles: random => {
    const users = 2 + random.upTo(8)
    const all = upTo(users * 2)
    return all.map(from => all.filter(to => to < users !== from < users))
  },
  scattered: random => {
    const count = 2 + random.upTo(30)
    return upTo(count).map(() =>
      upTo(random.upTo(8)).map(() => random.upTo(count))
    )
  },
  team: random => {
    const all = upTo(3 + random.upTo(15))
    return all.map(from => all.filter(to => to !== from))
  }
}

const HOLDERS: Record<string, (links: object[]) => object> = {
  error: links => Object.assign(new Error('linked'), { links }),
  fields: links =>
    Object.fromEntries(links.map((link, index) => [`to${index}`, link])),
  list: links => links,
  map: links => new Map(links.map((link, index) => [`to${index}`, link])),
  set: links => new Set(links)
}

interface Graph {
  ownLength: number
  ownReads: number
  nodes: object[]
  reads: number
  root: object
}

const isReadTooOften = (graph: Graph): boolean =>
  graph.reads > FREE_READS + graph.ownReads

const buildGraph = (
  edges: Edges,
  holder: (links: object[]) => object,
  hasToJson: boolean
): Graph => {
  const links = edges.map((): object[] => [])
  const graph: Graph = {
    ownLength: 0,
    ownReads: 0,
    nodes: [],
    reads: 0,
    root: {}
  }
  const nodes = edges.map((_, id) => {
    const values = { id, links: undefined as unknown, name: `node ${id}` }
    const node = {}
    for (const key of ['id', 'name', 'links'] as const) {
      Object.defineProperty(node, key, {
        enumerable: true,
        get: () => {
          graph.reads += 1
          values.links ??= holder(links[id] ?? [])
          return key === 'links' && isReadTooOften(graph)
            ? undefined
            : values[key]
        }
      })
    }
    return hasToJson
      ? Object.defineProperty(node, 'toJSON', { value: () => ({ ...node }) })
      : node
  })
  for (const [from, targets] of edges.entries()) {
    links[from]?.push(...targets.map(to => nodes[to] as object))
    graph.ownLength += 100 + targets.length * 24
    graph.ownReads += (3 + targets.length) * 10
  }
  graph.nodes = nodes
  graph.root = nodes[0] as object
  return graph
}

describe('a value whose objects refer to each other', () => {
  let captured: ReturnType<typeof spyConsole>

  beforeEach(() => {
    captured = spyConsole()
  })

  afterEach(() => {
    captured.restore()
  })

  const logLines = async (
    contexts: Record<string, unknown>[],
    config: Config
  ): Promise<string[]> => {
    const app = new Elysia()
      .use(logixlysia({ config: { showStartupMessage: false, ...config } }))
      .get('/', ({ request, store }) => {
        for (const context of contexts) {
          store.logger.info(request, 'graph', context)
        }
        return 'ok'
      })
    await app.handle(new Request('http://localhost/'))
    return captured.spies.info.mock.calls
      .slice(0, contexts.length)
      .map(([line]) => String(line))
  }

  const contextOf = async (value: unknown): Promise<unknown> => {
    const [line = ''] = await logLines([{ value }], { consoleFormat: 'json' })
    return (JSON.parse(line) as { context: { value: unknown } }).context.value
  }

  const ON_ONE_LINE: Config = {
    customLogFormat: '{message} {context}',
    showContextTree: false
  }

  const CONFIGS: [name: string, config: Config][] = [
    ['json', { consoleFormat: 'json' }],
    ['json, autoRedact', { autoRedact: true, consoleFormat: 'json' }],
    ['text', {}],
    ['text, autoRedact', { autoRedact: true }],
    ['text, every level a row', { contextDepth: Number.POSITIVE_INFINITY }],
    ['text, on one line', ON_ONE_LINE]
  ]

  test.each(CONFIGS)(
    'takes a line and reads bounded by its objects: %s',
    async (_, config) => {
      const cases = upTo(SEEDS).map(seed => {
        const random = seededRandom(seed)
        const family = random.pick(Object.keys(FAMILIES))
        const holder = random.pick(Object.keys(HOLDERS))
        const hasToJson = random.upTo(3) === 0
        const graph = buildGraph(
          FAMILIES[family]?.(random) ?? [],
          HOLDERS[holder] as (links: object[]) => object,
          hasToJson
        )
        const isSpread = random.upTo(3) === 0
        return { graph, name: { family, hasToJson, holder, isSpread, seed } }
      })
      const lines = await logLines(
        cases.map(({ graph, name }) =>
          name.isSpread ? { ...graph.nodes } : { graph: graph.root }
        ),
        config
      )

      expect(lines).toHaveLength(SEEDS)
      expect(
        cases
          .filter(
            ({ graph }, index) =>
              isReadTooOften(graph) ||
              (lines[index]?.length ?? 0) > FREE_LENGTH + graph.ownLength * 3
          )
          .map(({ name }) => name)
      ).toEqual([])
    }
  )

  test('takes a line that grows with its objects, not with the paths', async () => {
    const team = upTo(200)
    const graph = buildGraph(
      team.map(from => team.filter(to => to !== from)),
      links => links,
      false
    )
    const [line = ''] = await logLines([{ user: graph.root }], {
      consoleFormat: 'json'
    })
    expect(line.length).toBeLessThan(FREE_LENGTH + graph.ownLength)
    expect(isReadTooOften(graph)).toBe(false)
  })

  test.each([
    ['a text line', 'text'],
    ['a transport', 'transport']
  ])(
    'reads a graph once for all the fields that hold it: %s',
    async (_, to) => {
      const team = upTo(150)
      const graph = buildGraph(
        team.map(from => team.filter(other => other !== from)),
        links => links,
        false
      )
      const fields = { ...graph.nodes }
      if (to === 'text') {
        await logLines([fields], {})
      } else {
        snapshotMeta(fields)
      }
      expect(graph.reads).toBeLessThan(FREE_READS + team.length * 30)
    }
  )

  test.each([{ autoRedact: false }, { autoRedact: true }])(
    'still has a shared id, date and URL as text in a long line: %o',
    async ({ autoRedact }) => {
      const shared = {
        at: new Date(0),
        id: { toJSON: () => 'id-1' },
        url: new URL('http://localhost/a')
      }
      const rows = upTo(1000).map(index => ({ index, ...shared }))
      const [line = ''] = await logLines([{ rows }], {
        autoRedact,
        consoleFormat: 'json'
      })
      const { context } = JSON.parse(line) as { context: { rows: unknown[] } }
      expect(context.rows[999]).toEqual({
        at: '1970-01-01T00:00:00.000Z',
        id: 'id-1',
        index: 999,
        url: 'http://localhost/a'
      })
    }
  )

  test.each([{ consoleFormat: 'json' as const }, ON_ONE_LINE])(
    'has a long object once, however few refer to it: %o',
    async config => {
      const page = { text: 'x'.repeat(100_000) }
      const [line = ''] = await logLines(
        [{ pages: upTo(30).map(() => page) }],
        config
      )
      expect(line.length).toBeLessThan(120_000)
    }
  )

  test('is written as JSON does while the line is short', async () => {
    const owner = { id: 1, name: 'Ada' }
    const rows = upTo(100).map(id => ({ id, owner }))
    expect(await contextOf(rows)).toEqual(rows)
  })

  test('is written as JSON does at any length when it repeats nothing', async () => {
    const rows = upTo(5000).map(id => ({ id, owner: { name: 'Ada' } }))
    expect(await contextOf(rows)).toEqual(rows)
  })

  test('has each object in full once, and then as [Repeated] in a long line', async () => {
    const owners = upTo(3).map(id => ({ id, name: 'owner'.repeat(20) }))
    const late = { id: 3, name: 'late' }
    const rows = upTo(1000).map(id => ({
      id,
      owner: id < 900 ? owners[id % 3] : late
    }))
    const written = (await contextOf(rows)) as typeof rows

    expect(written.map(({ id }) => id)).toEqual(upTo(1000))
    expect(written.slice(0, 90)).toEqual(rows.slice(0, 90))
    expect(written[899]?.owner as unknown).toBe('[Repeated]')
    expect(written[900]?.owner).toEqual(late)
    expect(written[901]?.owner as unknown).toBe('[Repeated]')
  })

  test('still has [Circular] for an object inside itself in a long line', async () => {
    const node: Record<string, unknown> = { text: 'x'.repeat(FREE_LENGTH) }
    node.self = node
    expect(await contextOf(node)).toEqual({ ...node, self: '[Circular]' })
  })

  test('shows the same start in a text line, which cuts it at 2048', async () => {
    let tree: object = { leaf: true }
    for (const level of upTo(12)) {
      tree = { left: tree, level, right: tree }
    }
    const [line = ''] = await logLines([{ tree: [tree] }], {})
    expect(line).toEndWith(`  ${JSON.stringify([tree]).slice(0, 2048)}…`)
  })

  test.each(CONFIGS)(
    'reads a long text a few times, however many paths lead to it: %s',
    async (_, config) => {
      let reads = 0
      const leaf = {
        get text() {
          reads += 1
          return 'x'.repeat(100_000)
        }
      }
      let tree: object = leaf
      for (const level of upTo(5)) {
        tree = { left: tree, level, right: tree }
      }
      await logLines([{ tree }], config)
      expect(reads).toBeWithin(1, 10)
    }
  )

  test.each([
    { autoRedact: false, consoleFormat: 'json' as const },
    { autoRedact: true, consoleFormat: 'json' as const },
    { ...ON_ONE_LINE, autoRedact: false },
    { ...ON_ONE_LINE, autoRedact: true }
  ])(
    'still has [Circular] when toJSON returns a new object each time: %o',
    async config => {
      const [ada, bob] = ['Ada', 'Bob'].map(name => ({
        name,
        peer: undefined as unknown,
        toJSON() {
          return { name, peer: this.peer }
        }
      }))
      Object.assign(ada ?? {}, { peer: bob })
      Object.assign(bob ?? {}, { peer: ada })
      const [line = ''] = await logLines([{ ada }], config)
      expect(line).toContain(
        '{"ada":{"name":"Ada","peer":{"name":"Bob","peer":"[Circular]"}}}'
      )
    }
  )

  test('still has [Circular] when a getter of that new object leads back', async () => {
    const node = {
      toJSON: () => ({
        get self() {
          return node
        }
      })
    }
    const written = JSON.stringify(await contextOf(node))
    expect(written).toContain('[Circular]')
    expect(written).not.toContain('[Depth]')
  })

  test('calls toJSON for each object, not for each reference to it', async () => {
    let calls = 0
    const team = upTo(300).map(id => ({
      id,
      peers: [] as unknown[],
      toJSON() {
        calls += 1
        return { id, peers: [...this.peers] }
      }
    }))
    for (const person of team) {
      person.peers = team.filter(other => other !== person)
    }
    await logLines([{ team }], { autoRedact: true, consoleFormat: 'json' })
    expect(calls).toBeWithin(team.length, team.length + 1000)
  })

  test.each([{ autoRedact: false }, { autoRedact: true }])(
    'still has null for a shared object whose toJSON returns it: %o',
    async ({ autoRedact }) => {
      const nothing = { toJSON: () => null }
      const [line = ''] = await logLines(
        [{ text: 'x'.repeat(FREE_LENGTH), was: [nothing, nothing] }],
        { autoRedact, consoleFormat: 'json' }
      )
      expect(line).toContain('"was":[null,null]')
    }
  )

  test.each([
    ['a URL', new URL('http://localhost/a'), 'http://localhost/a'],
    ['a date', new Date(0), '1970-01-01T00:00:00.000Z'],
    ['a boxed string', new Object('id-1'), 'id-1'],
    ['a boxed number', new Object(7), 7]
  ])(
    'still has the text of a shared object whose toJSON returns %s',
    async (_, inner, text) => {
      const shared = { toJSON: () => inner }
      const [line = ''] = await logLines(
        [{ text: 'x'.repeat(FREE_LENGTH), was: [shared, shared, shared] }],
        { autoRedact: true, consoleFormat: 'json' }
      )
      const { context } = JSON.parse(line) as { context: { was: unknown } }
      expect(context.was).toEqual([text, text, text])
    }
  )

  test('shows a toJSON that throws as in a short text tree', async () => {
    const broken = {
      toJSON: () => {
        throw new Error('no JSON')
      }
    }
    const texts = upTo(20).map(() => 'x'.repeat(1000))
    const [short = '', long = ''] = await logLines(
      [{ broken }, { ...texts, broken }],
      {}
    )
    expect(short).toEndWith('broken  "[Unserializable]"')
    expect(long).toEndWith('broken  "[Unserializable]"')
  })

  test('runs a getter once to look and once to write', async () => {
    let reads = 0
    const rows = upTo(1000).map(id => ({
      get owner() {
        reads += 1
        return { id, name: 'Ada' }
      }
    }))
    const [line = ''] = await logLines([{ rows, total: 1n }], {
      consoleFormat: 'json'
    })
    expect(line).toContain('{"owner":{"id":999,"name":"Ada"}}')
    expect(reads).toBeWithin(1000, 2001)
  })

  test('counts only what is written: no method of an old-style class', async () => {
    const methods = Object.fromEntries(
      upTo(100).map(index => [`aMethodWithALongName${index}`, () => index])
    )
    const owner = { name: 'Ada' }
    const rows = upTo(50).map(id =>
      Object.assign(Object.create(methods) as object, { id, owner })
    )
    expect(await contextOf(rows)).toEqual(upTo(50).map(id => ({ id, owner })))
  })

  const long = 'x'.repeat(FREE_LENGTH + 1)

  test.each([
    ['a BigInt', 1n, '1'],
    ['a toJSON', { toJSON: () => 'id-1' }, 'id-1'],
    ['a map', new Map([['a', 1]]), { a: 1 }],
    [
      'a getter that throws',
      {
        get a() {
          throw new Error('no')
        }
      },
      { a: '[Unserializable]' }
    ]
  ])(
    'is once in full in what a transport sends beside %s',
    (_, odd, written) => {
      const user = { name: 'Ada' }
      const page = { odd, text: long, user }
      expect(
        snapshotMeta({ odd, first: page, second: page, third: { user } })
      ).toEqual({
        odd: written,
        first: { odd: written, text: long, user },
        second: '[Repeated]',
        third: { user: '[Repeated]' }
      })
    }
  )

  test('is in each field of a short record that a transport sends', () => {
    const user = { name: 'Ada' }
    const fields = Object.fromEntries(
      upTo(100).map(index => [`user${index}`, user])
    )
    expect(snapshotMeta({ id: 1n, ...fields })).toEqual({ id: '1', ...fields })
  })

  test('is in a long text tree once more in a row and once in a list', async () => {
    const user = { text: 'x'.repeat(1500) }
    const rows = Object.fromEntries(
      upTo(25).flatMap(index => [
        [`list${index}`, [user]],
        [`user${index}`, index < 15 ? 'none' : user]
      ])
    )
    const [line = ''] = await logLines([rows], {})
    const copies = line.slice(FREE_LENGTH + 1700).split(user.text).length - 1
    expect(copies).toBeWithin(1, 3)
    expect(line).toEndWith('user24  [Repeated]')
  })

  test('is bounded in what a transport sends', () => {
    const graph = buildGraph(
      upTo(17).map(from => upTo(17).filter(to => to !== from)),
      links => links,
      false
    )
    const meta = snapshotMeta({ context: { graph: graph.root } })
    expect(JSON.stringify(meta).length).toBeLessThan(
      FREE_LENGTH + graph.ownLength * 3
    )
    expect(isReadTooOften(graph)).toBe(false)
  })
})
