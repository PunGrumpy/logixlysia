import { describe, expect, test } from 'bun:test'
import { createDatadogTransport } from '../../src/datadog'
import { stubEnv, stubFetch } from './helpers'

const CLEAR_ENV = {
  DD_API_KEY: undefined,
  DD_ENV: undefined,
  DD_GIT_COMMIT_SHA: undefined,
  DD_GIT_REPOSITORY_URL: undefined,
  DD_HOSTNAME: undefined,
  DD_SERVICE: undefined,
  DD_SITE: undefined,
  DD_TAGS: undefined,
  DD_VERSION: undefined,
  // CI sets these, and the adapter reads them for the repository URL.
  GITHUB_REPOSITORY: undefined,
  GITHUB_SERVER_URL: undefined,
  VERCEL_GIT_PROVIDER: undefined,
  VERCEL_GIT_REPO_OWNER: undefined,
  VERCEL_GIT_REPO_SLUG: undefined
}

const sentEvent = async (
  env: Record<string, string>,
  tags?: Record<string, string>,
  meta?: Record<string, unknown>
): Promise<Record<string, unknown> | undefined> => {
  const restoreEnv = stubEnv({ ...CLEAR_ENV, ...env })
  const stub = stubFetch()
  try {
    const transport = createDatadogTransport({ apiKey: 'dd-key', tags })
    transport.log('INFO', 'hi', meta)
    await transport.flush()
    const events = JSON.parse(stub.calls[0]?.body ?? '[]') as Record<
      string,
      unknown
    >[]
    return events[0]
  } finally {
    stub.restore()
    restoreEnv()
  }
}

const eventsWithMeta = async (
  ...metas: Record<string, unknown>[]
): Promise<Record<string, unknown>[]> => {
  const restoreEnv = stubEnv(CLEAR_ENV)
  const stub = stubFetch()
  try {
    const transport = createDatadogTransport({ apiKey: 'dd-key' })
    for (const meta of metas) {
      transport.log('INFO', 'hi', meta)
    }
    await transport.flush()
    return JSON.parse(stub.calls[0]?.body ?? '[]') as Record<string, unknown>[]
  } finally {
    stub.restore()
    restoreEnv()
  }
}

const eventWithMeta = async (
  meta: Record<string, unknown>
): Promise<Record<string, unknown> | undefined> => {
  const [event] = await eventsWithMeta(meta)
  return event
}

const bytes = (value: unknown): number =>
  new TextEncoder().encode(JSON.stringify(value)).length

const sendLogs = async (
  logs: [string, Record<string, unknown>][],
  responses?: Parameters<typeof stubFetch>[0],
  maxBatchSize?: number
) => {
  const restoreEnv = stubEnv(CLEAR_ENV)
  const stub = stubFetch(responses)
  const errors: Error[] = []
  const dropped: unknown[] = []
  try {
    const transport = createDatadogTransport({
      apiKey: 'dd-key',
      maxBatchSize,
      onDropped: drop => dropped.push(drop),
      onError: failure => errors.push(failure as Error)
    })
    for (const [message, meta] of logs) {
      transport.log('INFO', message, meta)
    }
    await transport.flush()
    const bodies = stub.calls.map(
      call => JSON.parse(call.body) as Record<string, unknown>[]
    )
    return { bodies, dropped, errors, events: bodies[0] ?? [] }
  } finally {
    stub.restore()
    restoreEnv()
  }
}

const siteError = (site: string): string => {
  try {
    createDatadogTransport({ apiKey: 'dd-secret-key', site })
  } catch (error) {
    return (error as Error).message
  }
  return 'created'
}

const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736'
const SPAN_ID = '00f067aa0ba902b7'

describe('logixlysia/datadog', () => {
  test('throws without an API key', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      expect(() => createDatadogTransport()).toThrow('DD_API_KEY')
    } finally {
      restoreEnv()
    }
  })

  test('sends logs to the v2 intake with status and meta', async () => {
    const restoreEnv = stubEnv({
      ...CLEAR_ENV,
      DD_API_KEY: 'dd-key',
      DD_SERVICE: 'my-api'
    })
    const stub = stubFetch()
    try {
      const transport = createDatadogTransport({ tags: { team: 'backend' } })
      transport.log('WARNING', 'careful', {
        request: { method: 'GET', url: 'http://localhost/x' },
        status: 429
      })
      await transport.flush()

      const [call] = stub.calls
      expect(call?.url).toBe(
        'https://http-intake.logs.datadoghq.com/api/v2/logs'
      )
      expect(call?.headers['dd-api-key']).toBe('dd-key')

      const logs = JSON.parse(call?.body ?? '[]') as Record<string, unknown>[]
      expect(logs).toHaveLength(1)
      expect(logs[0]).toMatchObject({
        ddsource: 'logixlysia',
        ddtags: 'team:backend',
        http: { status_code: 429 },
        message: 'careful',
        request: { method: 'GET', url: 'http://localhost/x' },
        service: 'my-api',
        status: 'warning'
      })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('sends context.userId as usr.id', async () => {
    const event = await eventWithMeta({ context: { userId: 'user-42' } })

    expect(event?.usr).toEqual({ id: 'user-42' })
    expect(event?.context).toEqual({ userId: 'user-42' })
  })

  test('a logged usr object wins', async () => {
    const event = await eventWithMeta({
      context: { userId: 'a' },
      usr: { id: 'b', name: 'n' }
    })

    expect(event?.usr).toEqual({ id: 'b', name: 'n' })
  })

  test('no user id, no usr', async () => {
    const event = await eventWithMeta({ status: 200 })

    expect(event).not.toHaveProperty('usr')
  })

  test('a masked user id sends no usr', async () => {
    const event = await eventWithMeta({ context: { userId: '[REDACTED]' } })

    expect(event).not.toHaveProperty('usr')
  })

  test("the record's service names the service when the adapter has none", async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createDatadogTransport({ apiKey: 'dd-key' })
      transport.log('INFO', 'hi', { service: 'checkout' })
      await transport.flush()

      const events = JSON.parse(stub.calls[0]?.body ?? '[]') as Record<
        string,
        unknown
      >[]
      expect(events[0]?.service).toBe('checkout')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('the service option wins over the record', async () => {
    let restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const withOption = createDatadogTransport({
        apiKey: 'dd-key',
        service: 'api'
      })
      withOption.log('INFO', 'hi', { service: 'checkout' })
      await withOption.flush()

      let events = JSON.parse(stub.calls[0]?.body ?? '[]') as Record<
        string,
        unknown
      >[]
      expect(events[0]?.service).toBe('api')

      restoreEnv()
      restoreEnv = stubEnv({ ...CLEAR_ENV, DD_SERVICE: 'from-env' })
      const withEnvironment = createDatadogTransport({ apiKey: 'dd-key' })
      withEnvironment.log('INFO', 'hi', { service: 'checkout' })
      await withEnvironment.flush()

      events = JSON.parse(stub.calls[1]?.body ?? '[]') as Record<
        string,
        unknown
      >[]
      expect(events[0]?.service).toBe('from-env')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('a record service that is not a non-empty string is ignored', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const transport = createDatadogTransport({ apiKey: 'dd-key' })
      transport.log('INFO', 'empty', { service: '' })
      transport.log('INFO', 'number', { service: 42 })
      await transport.flush()

      const events = JSON.parse(stub.calls[0]?.body ?? '[]') as Record<
        string,
        unknown
      >[]
      expect(events[0]?.service).toBe('logixlysia')
      expect(events[1]?.service).toBe('logixlysia')
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('a request holds at most 1000 logs', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      expect(() =>
        createDatadogTransport({
          apiKey: 'dd-key',
          maxEntriesPerRequest: Number.POSITIVE_INFINITY
        })
      ).toThrow('maxEntriesPerRequest must be a positive integer')
      const transport = createDatadogTransport({
        apiKey: 'dd-key',
        maxBatchSize: 1001,
        maxEntriesPerRequest: 5000
      })
      for (let i = 0; i < 1001; i += 1) {
        transport.log('INFO', `log ${i}`)
      }
      await transport.flush()
      expect(
        stub.calls.map(call => (JSON.parse(call.body) as unknown[]).length)
      ).toEqual([1000, 1])
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('throws for a site that produces an invalid URL', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      expect(() =>
        createDatadogTransport({ apiKey: 'dd-key', site: 'bad site' })
      ).toThrow('Datadog')
    } finally {
      restoreEnv()
    }
  })

  test('throws at creation for a site that is a URL or an app host', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      for (const site of [
        'https://datadoghq.eu',
        'app.datadoghq.eu',
        'datadoghq.eu/',
        'http-intake.logs.datadoghq.eu',
        'datadoghq.eu:443',
        ' datadoghq.eu'
      ]) {
        const message = siteError(site)
        expect(message).toContain('site (DD_SITE) must be')
        expect(message).toContain("such as 'datadoghq.com'")
        expect(message).toContain("Did you mean 'datadoghq.eu'?")
        expect(message).not.toContain('dd-secret-key')
      }
    } finally {
      restoreEnv()
    }
  })

  test('a rejected site is not echoed and gets no guess when none is valid', () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    try {
      const withCredentials = siteError('https://user:pw@datadoghq.eu/x?k=v')
      expect(withCredentials).toContain("Did you mean 'datadoghq.eu'?")
      for (const leaked of ['user', 'pw', '/x', 'k=v']) {
        expect(withCredentials).not.toContain(leaked)
      }
      for (const site of ['', 'datadoghq', 'app.datadoghq', 'data_dog.com']) {
        const message = siteError(site)
        expect(message).toContain('site (DD_SITE) must be')
        expect(message).not.toContain('Did you mean')
      }
    } finally {
      restoreEnv()
    }
  })

  test('checks DD_SITE the same way', () => {
    const restoreEnv = stubEnv({ ...CLEAR_ENV, DD_SITE: 'app.datadoghq.com' })
    try {
      expect(() => createDatadogTransport({ apiKey: 'dd-key' })).toThrow(
        "Did you mean 'datadoghq.com'?"
      )
    } finally {
      restoreEnv()
    }
  })

  test('accepts every Datadog site hostname', async () => {
    const restoreEnv = stubEnv(CLEAR_ENV)
    const stub = stubFetch()
    try {
      const sites = [
        'datadoghq.com',
        'us3.datadoghq.com',
        'us5.datadoghq.com',
        'datadoghq.eu',
        'ap1.datadoghq.com',
        'ap2.datadoghq.com',
        'ddog-gov.com'
      ]
      await Promise.all(
        sites.map(site => {
          const transport = createDatadogTransport({ apiKey: 'dd-key', site })
          transport.log('INFO', 'hi')
          return transport.flush()
        })
      )
      expect(stub.calls.map(call => call.url).toSorted()).toEqual(
        sites
          .map(site => `https://http-intake.logs.${site}/api/v2/logs`)
          .toSorted()
      )
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('respects the DD_SITE region', async () => {
    const restoreEnv = stubEnv({ ...CLEAR_ENV, DD_SITE: 'datadoghq.eu' })
    const stub = stubFetch()
    try {
      const transport = createDatadogTransport({ apiKey: 'dd-key' })
      transport.log('INFO', 'hi')
      await transport.flush()
      expect(stub.calls[0]?.url).toBe(
        'https://http-intake.logs.datadoghq.eu/api/v2/logs'
      )
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  test('serializes BigInts and circular references instead of dropping the batch', async () => {
    const restoreEnv = stubEnv({ ...CLEAR_ENV, DD_API_KEY: 'dd-key' })
    const stub = stubFetch()
    try {
      const transport = createDatadogTransport()
      const node: Record<string, unknown> = { name: 'n' }
      node.self = node
      transport.log('INFO', 'a', { id: 1n })
      transport.log('INFO', 'b', { ok: true })
      transport.log('INFO', 'c', { node })
      await transport.flush()

      expect(stub.calls).toHaveLength(1)
      const events = JSON.parse(stub.calls[0]?.body ?? '[]') as Record<
        string,
        unknown
      >[]
      expect(events).toHaveLength(3)
      expect(events[0]?.id).toBe('1')
      expect(events[1]?.ok).toBe(true)
      expect(events[2]?.node).toMatchObject({ self: '[Circular]' })
    } finally {
      stub.restore()
      restoreEnv()
    }
  })

  describe('ddtags from DD_ENV, DD_VERSION and DD_TAGS', () => {
    test('DD_ENV and DD_VERSION become env and version tags', async () => {
      const event = await sentEvent({ DD_ENV: 'prod', DD_VERSION: '1.2.3' })
      expect(event?.ddtags).toBe('env:prod,version:1.2.3')
    })

    test('comma-separated DD_TAGS are sent as they are', async () => {
      const event = await sentEvent({ DD_TAGS: 'team:core,tier:1' })
      expect(event?.ddtags).toBe('team:core,tier:1')
    })

    test('space-separated DD_TAGS are joined with commas', async () => {
      const event = await sentEvent({ DD_TAGS: 'team:core tier:1' })
      expect(event?.ddtags).toBe('team:core,tier:1')
    })

    test('DD_TAGS, then DD_ENV, then the tags option', async () => {
      const event = await sentEvent(
        { DD_ENV: 'prod', DD_TAGS: 'team:core' },
        { region: 'eu' }
      )
      expect(event?.ddtags).toBe('team:core,env:prod,region:eu')
    })

    test('DD_ENV wins over an env tag in DD_TAGS', async () => {
      const event = await sentEvent({ DD_ENV: 'prod', DD_TAGS: 'env:staging' })
      expect(event?.ddtags).toBe('env:prod')
    })

    test('the tags option wins over DD_ENV', async () => {
      const event = await sentEvent({ DD_ENV: 'prod' }, { env: 'canary' })
      expect(event?.ddtags).toBe('env:canary')
    })

    test('no ddtags when none of the variables or the option is set', async () => {
      const event = await sentEvent({})
      expect(event).toBeDefined()
      expect(event).not.toHaveProperty('ddtags')
    })

    test('a DD_TAGS entry without a colon is sent bare', async () => {
      const event = await sentEvent({ DD_TAGS: 'standalone' })
      expect(event?.ddtags).toBe('standalone')
    })
  })

  describe('git tags for source code links', () => {
    const COMMIT = '0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c'
    const DEPLOYED = { context: { deployment: { commit: COMMIT } } }

    test('DD_GIT_COMMIT_SHA and DD_GIT_REPOSITORY_URL become git tags', async () => {
      const event = await sentEvent({
        DD_ENV: 'prod',
        DD_GIT_COMMIT_SHA: COMMIT,
        DD_GIT_REPOSITORY_URL: 'https://github.com/acme/api'
      })
      expect(event?.ddtags).toBe(
        `env:prod,git.commit.sha:${COMMIT},git.repository_url:https://github.com/acme/api`
      )
    })

    test("the record's deployment commit is tagged when DD_GIT_COMMIT_SHA is unset", async () => {
      const event = await sentEvent({ DD_ENV: 'prod' }, undefined, DEPLOYED)
      expect(event?.ddtags).toBe(`env:prod,git.commit.sha:${COMMIT}`)
      expect(event?.context).toEqual(DEPLOYED.context)
    })

    test('the deployment commit alone makes ddtags', async () => {
      const event = await sentEvent({}, undefined, DEPLOYED)
      expect(event?.ddtags).toBe(`git.commit.sha:${COMMIT}`)
    })

    test("DD_GIT_COMMIT_SHA wins over the record's deployment commit", async () => {
      const event = await sentEvent(
        { DD_GIT_COMMIT_SHA: 'from-env' },
        undefined,
        DEPLOYED
      )
      expect(event?.ddtags).toBe('git.commit.sha:from-env')
    })

    test('the repository URL falls back to the GitHub Actions variables', async () => {
      const event = await sentEvent({
        GITHUB_REPOSITORY: 'acme/api',
        GITHUB_SERVER_URL: 'https://github.com'
      })
      expect(event?.ddtags).toBe(
        'git.repository_url:https://github.com/acme/api'
      )
    })

    test.each([
      ['github', 'https://github.com/acme/api'],
      ['gitlab', 'https://gitlab.com/acme/api'],
      ['bitbucket', 'https://bitbucket.org/acme/api']
    ])(
      'the repository URL falls back to Vercel for %s',
      async (provider, url) => {
        const event = await sentEvent({
          VERCEL_GIT_PROVIDER: provider,
          VERCEL_GIT_REPO_OWNER: 'acme',
          VERCEL_GIT_REPO_SLUG: 'api'
        })
        expect(event?.ddtags).toBe(`git.repository_url:${url}`)
      }
    )

    test('a Vercel provider with no known host gives no repository URL', async () => {
      const event = await sentEvent({
        VERCEL_GIT_PROVIDER: 'other',
        VERCEL_GIT_REPO_OWNER: 'acme',
        VERCEL_GIT_REPO_SLUG: 'api'
      })
      expect(event).not.toHaveProperty('ddtags')
    })

    test('DD_GIT_REPOSITORY_URL, then GitHub, then Vercel', async () => {
      const vercel = {
        VERCEL_GIT_PROVIDER: 'gitlab',
        VERCEL_GIT_REPO_OWNER: 'acme',
        VERCEL_GIT_REPO_SLUG: 'vercel'
      }
      const github = {
        GITHUB_REPOSITORY: 'acme/github',
        GITHUB_SERVER_URL: 'https://github.com'
      }
      const fromGithub = await sentEvent({ ...vercel, ...github })
      expect(fromGithub?.ddtags).toBe(
        'git.repository_url:https://github.com/acme/github'
      )
      const fromDatadog = await sentEvent({
        ...vercel,
        ...github,
        DD_GIT_REPOSITORY_URL: 'https://example.com/acme/dd'
      })
      expect(fromDatadog?.ddtags).toBe(
        'git.repository_url:https://example.com/acme/dd'
      )
    })

    test('git tags in DD_TAGS win over the platform fallbacks', async () => {
      const event = await sentEvent(
        {
          DD_TAGS:
            'git.commit.sha:pinned,git.repository_url:example.com/acme/api',
          GITHUB_REPOSITORY: 'acme/other',
          GITHUB_SERVER_URL: 'https://github.com'
        },
        undefined,
        DEPLOYED
      )
      expect(event?.ddtags).toBe(
        'git.commit.sha:pinned,git.repository_url:example.com/acme/api'
      )
    })

    test('the tags option wins over every git source', async () => {
      const event = await sentEvent(
        {
          DD_GIT_COMMIT_SHA: 'from-env',
          DD_GIT_REPOSITORY_URL: 'https://github.com/acme/env'
        },
        {
          'git.commit.sha': 'pinned',
          'git.repository_url': 'https://github.com/acme/option'
        },
        DEPLOYED
      )
      expect(event?.ddtags).toBe(
        'git.commit.sha:pinned,git.repository_url:https://github.com/acme/option'
      )
    })

    test.each([
      [
        'DD_GIT_REPOSITORY_URL',
        { DD_GIT_REPOSITORY_URL: 'https://ci:s3cret@github.com/acme/api' }
      ],
      [
        'GITHUB_SERVER_URL',
        {
          GITHUB_REPOSITORY: 'acme/api',
          GITHUB_SERVER_URL: 'https://ci:s3cret@github.com'
        }
      ]
    ])('credentials in %s are not sent', async (_name, env) => {
      const event = await sentEvent(env)
      expect(event?.ddtags).toBe(
        'git.repository_url:https://github.com/acme/api'
      )
    })

    test.each<
      [
        string,
        Record<string, string>,
        Record<string, string> | undefined,
        string
      ]
    >([
      [
        'a URL with no scheme',
        { DD_GIT_REPOSITORY_URL: 'ci:s3cret@github.com/acme/api' },
        undefined,
        'github.com/acme/api'
      ],
      [
        'a password with a raw @',
        { DD_GIT_REPOSITORY_URL: 'https://ci:s3cret@part@github.com/acme/api' },
        undefined,
        'https://github.com/acme/api'
      ],
      [
        'a GITHUB_SERVER_URL with no scheme',
        {
          GITHUB_REPOSITORY: 'acme/api',
          GITHUB_SERVER_URL: 'ci:s3cret@github.com'
        },
        undefined,
        'github.com/acme/api'
      ],
      [
        'DD_TAGS',
        { DD_TAGS: 'git.repository_url:https://ci:s3cret@github.com/acme/api' },
        undefined,
        'https://github.com/acme/api'
      ],
      [
        'the tags option',
        {},
        { 'git.repository_url': 'https://ci:s3cret@github.com/acme/api' },
        'https://github.com/acme/api'
      ]
    ])('credentials are left out of %s', async (_name, env, tags, url) => {
      const event = await sentEvent(env, tags)
      expect(event?.ddtags).toBe(`git.repository_url:${url}`)
    })

    test.each([
      ['a comma', 'abc,env:staging'],
      ['whitespace', 'abc env:staging']
    ])('a commit with %s is left out', async (_name, commit) => {
      const fromEnv = await sentEvent({
        DD_ENV: 'prod',
        DD_GIT_COMMIT_SHA: commit
      })
      expect(fromEnv?.ddtags).toBe('env:prod')
      const fromRecord = await sentEvent({ DD_ENV: 'prod' }, undefined, {
        context: { deployment: { commit } }
      })
      expect(fromRecord?.ddtags).toBe('env:prod')
    })

    test('a repository URL with a comma is left out and adds no tag', async () => {
      const event = await sentEvent(
        {
          DD_GIT_REPOSITORY_URL:
            'https://github.com/acme/api,git.commit.sha:pinned'
        },
        undefined,
        DEPLOYED
      )
      expect(event?.ddtags).toBe(`git.commit.sha:${COMMIT}`)
    })

    test("the commit is added to the record's ddtags when the transport has no tags", async () => {
      const event = await sentEvent({}, undefined, {
        ...DEPLOYED,
        ddtags: 'team:backend'
      })
      expect(event?.ddtags).toBe(`team:backend,git.commit.sha:${COMMIT}`)
    })

    test("the transport's tags still replace the record's ddtags", async () => {
      const event = await sentEvent({ DD_ENV: 'prod' }, undefined, {
        ...DEPLOYED,
        ddtags: 'team:backend'
      })
      expect(event?.ddtags).toBe(`env:prod,git.commit.sha:${COMMIT}`)
    })

    test.each([
      ['an SSH remote', 'git@github.com:acme/api.git'],
      ['an ssh:// URL', 'ssh://git@github.com/acme/api.git']
    ])('the git user of %s is kept', async (_name, url) => {
      const event = await sentEvent({ DD_GIT_REPOSITORY_URL: url })
      expect(event?.ddtags).toBe(`git.repository_url:${url}`)
    })

    test.each([
      ['a token as the user name', 'https://ghp_x@github.com/acme/api'],
      ['the git user with a password', 'https://git:s3cret@github.com/acme/api']
    ])('%s is removed', async (_name, url) => {
      const event = await sentEvent({ DD_GIT_REPOSITORY_URL: url })
      expect(event?.ddtags).toBe(
        'git.repository_url:https://github.com/acme/api'
      )
    })

    test.each(['ci:s3cret@', 'https://ci:s3cret@'])(
      'a repository URL that is only credentials, %s, is left out',
      async url => {
        const event = await sentEvent({ DD_GIT_REPOSITORY_URL: url })
        expect(event).toBeDefined()
        expect(event).not.toHaveProperty('ddtags')
      }
    )

    test("a commit already in the record's ddtags is not added again", async () => {
      const event = await sentEvent({}, undefined, {
        ...DEPLOYED,
        ddtags: 'git.commit.sha:manual,team:backend'
      })
      expect(event?.ddtags).toBe('git.commit.sha:manual,team:backend')
    })
  })

  describe('trace correlation', () => {
    test('copies the trace and span ids to the top level', async () => {
      const event = await eventWithMeta({
        context: { span_id: SPAN_ID, trace_id: TRACE_ID }
      })
      expect(event?.trace_id).toBe(TRACE_ID)
      expect(event?.span_id).toBe(SPAN_ID)
      expect(event?.context).toEqual({ span_id: SPAN_ID, trace_id: TRACE_ID })
    })

    test('lowercases the ids', async () => {
      const event = await eventWithMeta({
        context: {
          span_id: SPAN_ID.toUpperCase(),
          trace_id: TRACE_ID.toUpperCase()
        }
      })
      expect(event?.trace_id).toBe(TRACE_ID)
      expect(event?.span_id).toBe(SPAN_ID)
    })

    test('leaves out an id that is not valid', async () => {
      const invalidTraceIds = [
        TRACE_ID.slice(1),
        'z'.repeat(32),
        '0'.repeat(32),
        42
      ]
      const events = await eventsWithMeta(
        ...invalidTraceIds.map(traceId => ({
          context: { span_id: SPAN_ID, trace_id: traceId }
        })),
        { context: { span_id: 'not-a-span', trace_id: TRACE_ID } }
      )
      expect(events).toHaveLength(invalidTraceIds.length + 1)
      const validTrace = events.pop()
      for (const event of events) {
        expect(event).not.toHaveProperty('trace_id')
        expect(event).not.toHaveProperty('span_id')
      }
      expect(validTrace?.trace_id).toBe(TRACE_ID)
      expect(validTrace).not.toHaveProperty('span_id')
    })

    test('sends no span id without a trace id', async () => {
      const event = await eventWithMeta({ context: { span_id: SPAN_ID } })
      expect(event).toBeDefined()
      expect(event).not.toHaveProperty('span_id')
      expect(event).not.toHaveProperty('trace_id')
    })

    test('keeps a top-level trace_id the caller put in the record when the context has none', async () => {
      const event = await eventWithMeta({ trace_id: 'custom' })
      expect(event?.trace_id).toBe('custom')
    })

    test('the context ids replace top-level ids the caller put in the record', async () => {
      const event = await eventWithMeta({
        context: { span_id: SPAN_ID, trace_id: TRACE_ID },
        span_id: 'custom-span',
        trace_id: 'custom-trace'
      })
      expect(event?.trace_id).toBe(TRACE_ID)
      expect(event?.span_id).toBe(SPAN_ID)
    })

    test("drops the caller's top-level span_id when the context has a trace id and no span id", async () => {
      const events = await eventsWithMeta(
        { context: { trace_id: TRACE_ID }, span_id: 'custom-span' },
        {
          context: { span_id: 'not-a-span', trace_id: TRACE_ID },
          span_id: 'custom-span'
        }
      )
      expect(events).toHaveLength(2)
      for (const event of events) {
        expect(event.trace_id).toBe(TRACE_ID)
        expect(event).not.toHaveProperty('span_id')
      }
    })

    test("does not send the caller's span as span_id", async () => {
      const event = await eventWithMeta({
        context: { parent_span_id: SPAN_ID, trace_id: TRACE_ID }
      })
      expect(event?.trace_id).toBe(TRACE_ID)
      expect(event).not.toHaveProperty('span_id')
    })
  })

  describe('size limit', () => {
    const MAX_LOG_BYTES = 1_000_000
    const BIG_META = {
      context: { blob: 'x'.repeat(2_000_000), requestId: 'r1' },
      request: { method: 'GET', url: 'http://localhost/a' }
    }

    test('a record over 1 MB loses its largest field and names it', async () => {
      const { bodies, dropped, errors, events } = await sendLogs([
        ['big', BIG_META]
      ])
      expect(bodies).toHaveLength(1)
      const [event] = events
      expect(bytes(event)).toBeLessThanOrEqual(MAX_LOG_BYTES)
      expect(event?.context).toEqual({ requestId: 'r1' })
      expect(event?.logixlysiaTrimmedFields).toEqual(['context.blob'])
      expect(event?.request).toEqual(BIG_META.request)
      expect(BIG_META.context.blob).toHaveLength(2_000_000)
      expect(errors).toHaveLength(1)
      expect(errors[0]?.message).toContain('1 MB')
      expect(errors[0]?.message).not.toContain('blob')
      expect(dropped).toEqual([])
    })

    test('fields go largest first and stop once the record fits', async () => {
      const { events } = await sendLogs([
        [
          'hi',
          { a: 'x'.repeat(700_000), b: 'y'.repeat(600_000), c: 'z'.repeat(10) }
        ]
      ])
      const [event] = events
      expect(event?.logixlysiaTrimmedFields).toEqual(['a'])
      expect(event?.b).toBe('y'.repeat(600_000))
      expect(event?.c).toBe('z'.repeat(10))
    })

    test('a record with thousands of small fields is trimmed in one pass and lists 50 names', async () => {
      const context = Object.fromEntries(
        Array.from({ length: 20_000 }, (_, i) => [`k${i}`, 'v'.repeat(60)])
      )
      // Serializing the whole record once per removed field froze the process.
      // Counted by hand: a spy would keep every string it returned.
      const { stringify } = JSON
      let wholeRecords = 0
      JSON.stringify = ((...args: Parameters<typeof stringify>) => {
        const text = stringify(...args)
        if (typeof text === 'string' && text.length > MAX_LOG_BYTES / 2) {
          wholeRecords += 1
        }
        return text
      }) as typeof stringify
      let sent: Awaited<ReturnType<typeof sendLogs>>
      try {
        sent = await sendLogs([['wide', { context }]])
      } finally {
        JSON.stringify = stringify
      }
      // Once as it is logged, once to measure it and once to check the trim.
      expect(wholeRecords).toBeLessThanOrEqual(3)
      const { bodies, errors, events } = sent
      expect(bodies).toHaveLength(1)
      const [event] = events
      expect(bytes(event)).toBeLessThanOrEqual(MAX_LOG_BYTES)
      const kept = Object.keys(event?.context as object).length
      const names = event?.logixlysiaTrimmedFields as string[]
      expect(names).toHaveLength(51)
      expect(names[0]).toMatch(/^context\.k\d+$/u)
      expect(names[50]).toBe(`... and ${20_000 - kept - 50} more`)
      expect(errors[0]?.message).toContain(`${20_000 - kept} field(s)`)
    }, 5000)

    test('a message over 1 MB is cut and marked', async () => {
      const { dropped, errors, events } = await sendLogs([
        ['m'.repeat(1_100_000), {}]
      ])
      const [event] = events
      expect(bytes(event)).toBeLessThanOrEqual(MAX_LOG_BYTES)
      expect(String(event?.message).endsWith('…[truncated]')).toBe(true)
      expect(event?.logixlysiaTrimmedFields).toContain('message')
      expect(errors).toHaveLength(1)
      expect(dropped).toEqual([])
    })

    test('multi-byte text is measured in bytes', async () => {
      const { events } = await sendLogs([['hi', { note: 'é'.repeat(600_000) }]])
      expect(events[0]?.logixlysiaTrimmedFields).toEqual(['note'])
    })

    test('a record under the limit is sent as it is', async () => {
      const { errors, events } = await sendLogs([
        ['hi', { context: { requestId: 'r1' } }]
      ])
      expect(events[0]).not.toHaveProperty('logixlysiaTrimmedFields')
      expect(events[0]?.context).toEqual({ requestId: 'r1' })
      expect(errors).toEqual([])
    })

    test('a trimmed record is reported once when a 413 splits its batch', async () => {
      const { bodies, errors } = await sendLogs(
        [
          ['big', BIG_META],
          ['small', { a: 1 }]
        ],
        [{ status: 413 }, { status: 202 }, { status: 202 }],
        2
      )
      expect(
        errors.filter(failure => failure.message.includes('1 MB'))
      ).toHaveLength(1)
      const trimmed = bodies
        .slice(1)
        .flat()
        .find(event => event.message === 'big')
      expect(trimmed?.logixlysiaTrimmedFields).toEqual(['context.blob'])
    })

    test('the other records of the batch are untouched', async () => {
      const { events } = await sendLogs([
        ['big', BIG_META],
        ['small', { a: 1 }]
      ])
      const today = await eventWithMeta({ a: 1 })
      expect(events[1]).toEqual({
        ...today,
        message: 'small',
        timestamp: events[1]?.timestamp
      })
    })
  })
})
