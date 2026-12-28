import type {
  EnricherFields,
  EnricherLike,
  EnricherResponseInput,
  SinkErrorContext
} from '../interfaces'
import { catchRejection, isThenable } from '../utils/hook'
import { isRecord } from '../utils/is-record'
import { createErrorReporter } from '../utils/report'
import { copyFields } from '../utils/stack'
import type { RequestContextStore } from './request-context'

const reportEnricherError = createErrorReporter('enricher', 'enricher failed')

const ASYNC_ENRICHER_MESSAGE =
  'enrichers must be synchronous; this one returned a promise, so its fields were not merged'

const UNCALLED_ENRICHER_MESSAGE =
  'an enricher returned another enricher, not fields; call the function you passed, as in geoEnricher()'

type RequestPhase = (request: Request) => EnricherFields
type ResponsePhase = (input: EnricherResponseInput) => EnricherFields

export interface ResolvedEnrichers {
  request: RequestPhase[]
  response: ResponsePhase[]
}

export const resolveEnrichers = (
  enrichers?: EnricherLike[]
): ResolvedEnrichers | undefined => {
  const request: RequestPhase[] = []
  const response: ResponsePhase[] = []

  for (const enricher of enrichers ?? []) {
    if (typeof enricher === 'function') {
      request.push(enricher)
      continue
    }
    if (enricher.request) {
      request.push(enricher.request.bind(enricher))
    }
    if (enricher.response) {
      response.push(enricher.response.bind(enricher))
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
        catchRejection(fields)
        throw new TypeError(ASYNC_ENRICHER_MESSAGE)
      }
      if (
        typeof fields.request === 'function' ||
        typeof fields.response === 'function'
      ) {
        throw new TypeError(UNCALLED_ENRICHER_MESSAGE)
      }
      // Copied first, so a field that throws when read is reported here; the
      // store would merge a placeholder for it.
      contextStore.mergeContext(key, copyFields(fields))
    } catch (error) {
      reportEnricherError(error, onError, hook)
    }
  }
}

export const applyRequestEnrichers = (
  enrichers: ResolvedEnrichers,
  contextStore: RequestContextStore,
  request: Request,
  onError: ((context: SinkErrorContext) => void) | undefined,
  dispatch: object
): void => runPhase(enrichers.request, request, contextStore, dispatch, onError)

export const applyResponseEnrichers = (
  enrichers: ResolvedEnrichers,
  contextStore: RequestContextStore,
  input: EnricherResponseInput,
  onError: ((context: SinkErrorContext) => void) | undefined,
  dispatch: object
): void => runPhase(enrichers.response, input, contextStore, dispatch, onError)
