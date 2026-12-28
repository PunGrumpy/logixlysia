import { Elysia } from 'elysia'
import { withRedaction } from '../../src/desertant'
import type { NeuralRedactorSource } from '../../src/desertant'
import { createHttpTransport } from '../../src/http'
import type { HttpTransportInput } from '../../src/http'
import { logixlysia } from '../../src/index'
import type { Options, Transport } from '../../src/index'
import { neverSettles } from '../_helpers/never-settles'
import { sleep } from '../_helpers/sleep'

type Hook = () => unknown

/** When a hook logs. */
const WHENS = {
  'after an await': (log: Hook) => async () => {
    await Promise.resolve()
    log()
  },
  'at once': (log: Hook) => log,
  'from a timer': (log: Hook) => () => {
    setTimeout(log, 1)
  }
}

const adapter = (
  options: HttpTransportInput['options'],
  input: Partial<HttpTransportInput> = {}
): Transport =>
  createHttpTransport({
    body: () => '',
    headers: {},
    name: 'Test',
    options: {
      flushIntervalMs: 1,
      maxBatchSize: 1,
      onError: () => {},
      retries: 0,
      ...options
    },
    url: 'https://ingest.example/v1',
    ...input
  })

const fullAdapter = (onDropped: Hook): Transport =>
  adapter({ maxPendingBatches: 2, onDropped })

const model = (redaction: (text: string) => unknown): NeuralRedactorSource =>
  ({ redaction }) as unknown as NeuralRedactorSource
const down = (): never => {
  throw new Error('down')
}

/** Sinks that in the end lose each line of the app, and call `hook` for it. */
const LOSSES = {
  'the onDropped of a full adapter': fullAdapter,
  'the onDropped of a full adapter behind a model that answers at once': (
    hook: Hook
  ) =>
    withRedaction(
      fullAdapter(hook),
      model(text => ({ redactedText: text })),
      { onError: () => {} }
    ),
  'the onDropped of a full adapter behind a slow model': (hook: Hook) =>
    withRedaction(
      fullAdapter(hook),
      model(async text => {
        await sleep(0)
        return { redactedText: text }
      }),
      { onError: () => {} }
    ),
  'the onDropped of a full withRedaction': (hook: Hook) =>
    withRedaction({ log: () => {} }, model(neverSettles), {
      maxQueue: 1,
      onDropped: hook,
      onError: () => {}
    }),
  'the onDropped of an adapter that cannot build its requests': (hook: Hook) =>
    adapter({ onDropped: hook }, { body: down }),
  'the onDropped of an adapter whose vendor rejects each entry': (hook: Hook) =>
    adapter({ onDropped: hook }, { rejected: () => ({ count: 1 }) }),
  'the onDropped of withRedaction when the model fails': (hook: Hook) =>
    withRedaction({ log: () => {} }, model(down), {
      onDropped: hook,
      onError: () => {}
    }),
  'the onError of a full withRedaction': (hook: Hook) =>
    withRedaction({ log: () => {} }, model(neverSettles), {
      maxQueue: 1,
      onError: hook
    }),
  'the onError of withRedaction when the model fails': (hook: Hook) =>
    withRedaction({ log: () => {} }, model(down), { onError: hook }),
  'the onError of withRedaction when the transport fails': (hook: Hook) =>
    withRedaction(
      { log: down },
      model(text => ({ redactedText: text })),
      {
        onError: hook
      }
    )
}

type Loss = keyof typeof LOSSES
type When = keyof typeof WHENS

export interface HookThatLogs {
  loss: Loss
  when: When
}

export const HOOKS_THAT_LOG: HookThatLogs[] = (
  Object.keys(LOSSES) as Loss[]
).flatMap(loss => (Object.keys(WHENS) as When[]).map(when => ({ loss, when })))

/**
 * An app with one sink that loses its lines and a hook that logs each loss.
 * After `enough` calls the hook logs no more, so that a loop ends.
 */
export const createDroppingApp = (
  { loss, when }: HookThatLogs,
  enough = Number.POSITIVE_INFINITY
) => {
  let calls = 0
  const logLoss = WHENS[when](() =>
    plugin.store.logger.warn(new Request('http://localhost/lost'), 'lost')
  )
  const hook = (): unknown => {
    calls += 1
    return calls < enough ? logLoss() : undefined
  }
  const options: Options = {
    config: {
      onError: () => {},
      showStartupMessage: false,
      transports: [LOSSES[loss](hook)],
      useTransportsOnly: true
    }
  }
  const plugin = logixlysia(options)
  const app = new Elysia().use(plugin).get('/', () => 'ok')
  const serve = async (requests: number): Promise<void> => {
    if (requests > 0) {
      await app.handle(new Request('http://localhost/'))
      await sleep(5)
      await serve(requests - 1)
    }
  }
  return {
    /** Serves `requests`, and returns how often the hook ran for them. */
    callsAfter: async (requests: number): Promise<number> => {
      const before = calls
      await serve(requests)
      await sleep(20)
      return calls - before
    }
  }
}
