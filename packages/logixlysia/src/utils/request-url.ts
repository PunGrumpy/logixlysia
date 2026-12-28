import { sanitizeLogText } from './sanitize'
import { jobPath, printJobPath } from './synthetic-request'

const MAX_UNPARSABLE_URL_LENGTH = 1024
const ORIGIN = /^[a-z][a-z\d+.-]*:\/\/[^/?#]*/iu

/**
 * Bun builds the URL with the Host header as the client sent it. Elysia routes a
 * request whose host no URL can have, such as `x:99999`, by its path as usual.
 */
const parseUrl = (url: string): URL => {
  try {
    return new URL(url)
  } catch {
    return new URL(url.replace(ORIGIN, 'http://localhost'))
  }
}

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
    const { pathname, search } = parseUrl(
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
