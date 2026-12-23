import { sanitizeLogText } from './sanitize'
import { jobPath, printJobPath } from './synthetic-request'

const MAX_UNPARSABLE_URL_LENGTH = 1024

export const parseRequestUrlOnce = (
  request: Pick<Request, 'url'>
): { pathname: string; search: string } => {
  const path = jobPath(request)
  if (path !== undefined) {
    return { pathname: printJobPath(path), search: '' }
  }
  try {
    const { url } = request
    // An HTTP/1.0 request without a Host header has no origin in its URL.
    const { pathname, search } = new URL(
      url.startsWith('/') ? `http://localhost${url}` : url
    )
    return { pathname, search }
  } catch {
    return {
      pathname: sanitizeLogText(request.url || '/', MAX_UNPARSABLE_URL_LENGTH),
      search: ''
    }
  }
}
