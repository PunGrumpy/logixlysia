import type { Options } from '../interfaces'
import { renderBanner } from './banner'

export const startServer = (
  server:
    | { port?: number; hostname?: string; protocol?: string | null }
    | undefined,
  { config }: Options
): void => {
  const quiet =
    config?.consoleFormat === 'json' ||
    config?.useTransportsOnly === true ||
    config?.disableInternalLogger === true
  if (!(config?.showStartupMessage ?? !quiet)) {
    return
  }

  let url: string | null = null
  if (server) {
    const { port, hostname, protocol } = server
    if (port === undefined || !hostname || !protocol) {
      return
    }
    const isBareIpv6 = hostname.includes(':') && !hostname.startsWith('[')
    url = `${protocol}://${isBareIpv6 ? `[${hostname}]` : hostname}:${port}`
  }

  if (config?.startupMessageFormat === 'simple') {
    console.log(url ? `🦊 Elysia is running at ${url}` : '🦊 Elysia is running')
  } else {
    console.log(renderBanner(url))
  }
}
