import type {
  EnricherFields,
  EnricherLike,
  EnricherResponseInput,
  SinkErrorContext
} from '../interfaces'
import { isRecord } from '../utils/is-record'
import { createErrorReporter } from '../utils/report'
import type { RequestContextStore } from './request-context'

const reportEnricherError = createErrorReporter('enricher', 'enricher failed')

const ASYNC_ENRICHER_MESSAGE =
  'enrichers must be synchronous; this one returned a promise, so its fields were not merged'

const swallowRejection = async (
  thenable: PromiseLike<unknown>
): Promise<void> => {
  try {
    await thenable
  } catch {
    // The enricher is already reported; its rejection must not go unhandled.
  }
}

const isThenable = (value: object): value is PromiseLike<unknown> =>
  typeof (value as { then?: unknown }).then === 'function'

type RequestPhase = (request: Request) => EnricherFields
type ResponsePhase = (input: EnricherResponseInput) => EnricherFields

export interface ResolvedEnrichers {
  request: RequestPhase[]
  response: ResponsePhase[]
}

export const resolveEnrichers = (
  enrichers?: EnricherLike[]
): ResolvedEnrichers | undefined => {
  if (!enrichers?.length) {
    return
  }

  const request: RequestPhase[] = []
  const response: ResponsePhase[] = []

  for (const enricher of enrichers) {
    if (typeof enricher === 'function') {
      request.push(enricher)
      continue
    }
    if (enricher.request) {
      request.push(enricher.request)
    }
    if (enricher.response) {
      response.push(enricher.response)
    }
  }

  return request.length === 0 && response.length === 0
    ? undefined
    : { request, response }
}

const runPhase = <TInput>(
  hooks: ((input: TInput) => EnricherFields)[],
  input: TInput,
  contextStore: RequestContextStore,
  key: object,
  onError?: (context: SinkErrorContext) => void
): void => {
  for (const hook of hooks) {
    try {
      const fields = hook(input)
      if (!isRecord(fields)) {
        continue
      }
      if (isThenable(fields)) {
        swallowRejection(fields)
        reportEnricherError(new TypeError(ASYNC_ENRICHER_MESSAGE), onError)
        continue
      }
      // Copied first, so a field that throws when read is reported here; the
      // store would merge a placeholder for it.
      contextStore.mergeContext(key, { ...fields })
    } catch (error) {
      reportEnricherError(error, onError)
    }
  }
}

export const applyRequestEnrichers = (
  enrichers: ResolvedEnrichers,
  contextStore: RequestContextStore,
  request: Request,
  onError?: (context: SinkErrorContext) => void
): void => {
  runPhase(enrichers.request, request, contextStore, request, onError)
}

export const applyResponseEnrichers = (
  enrichers: ResolvedEnrichers,
  contextStore: RequestContextStore,
  input: EnricherResponseInput,
  onError: ((context: SinkErrorContext) => void) | undefined,
  dispatch: object
): void => {
  runPhase(enrichers.response, input, contextStore, dispatch, onError)
}
