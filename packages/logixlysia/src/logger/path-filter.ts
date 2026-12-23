import type { LogFilter } from '../interfaces'
import { resolveAccessLineFilter } from '../sampling/access-line'
import { parseRequestUrlOnce } from '../utils/request-url'
import { isJobRequest } from '../utils/synthetic-request'

/** Decides once per request whether its records are written at all. */
export interface PathFilter {
  excludes: (request: Request) => boolean
}

/**
 * Compiles `include`/`exclude` into a filter of its own, with its own
 * per-request verdicts; `undefined` when neither is set. The caller builds it
 * once and hands the same filter to everything that must agree on a request.
 * A path too long to match is logged, or padding one would hide a route.
 */
export const resolvePathFilter = (
  filter: LogFilter | undefined
): PathFilter | undefined => {
  const hidesPath = resolveAccessLineFilter(filter)
  if (hidesPath === undefined) {
    return
  }

  const verdicts = new WeakMap<Request, boolean>()
  return {
    excludes(request) {
      let verdict = verdicts.get(request)
      if (verdict === undefined) {
        // A job is not a route; its name is not a path to match.
        verdict =
          !isJobRequest(request) &&
          hidesPath(parseRequestUrlOnce(request).pathname)
        verdicts.set(request, verdict)
      }
      return verdict
    }
  }
}
