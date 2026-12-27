import { Elysia } from 'elysia'

/** Elysia 1.x keeps an instance's lifecycle hooks on an `event` table. */
export const isElysia2 = !('event' in new Elysia())

// A variable specifier keeps the typecheck, which runs against Elysia 1.4,
// from resolving a subpath only 2.x ships.
const websocketSubpath = 'elysia/websocket'
const { websocket } = isElysia2
  ? ((await import(websocketSubpath)) as { websocket: () => Elysia })
  : { websocket: () => new Elysia() }

/** Elysia 2 builds `.ws()` routes only on an app that installed this. */
export const websocketCapability = (): Elysia => websocket()

/**
 * The context a socket handler reads its `log` and `store` from: `ws.data`
 * on 1.x, the socket itself on 2.x.
 */
export const wsContext = <Socket extends { data?: unknown }>(
  ws: Socket
): Socket['data'] => (isElysia2 ? ws : ws.data) as Socket['data']

// Asked of Elysia itself, not read from its version: 1.x and 2.0.0-rc.9
// report a static route, the 2.0 betas and rc.7 report none.
const reportsStaticRoute =
  (await new Elysia()
    .get('/probe', ({ route }) => String(route))
    .handle(new Request('http://localhost/probe'))
    .then(response => response.text())) === '/probe'

/** The `route` a static route's record carries: none where Elysia reports none. */
export const staticRoute = (route: string): { route?: string } =>
  reportsStaticRoute ? { route } : {}

/** The scope of a hook for the whole app. Elysia 2 throws for the object, and 1.x reads the string as `local`. */
export const APP_WIDE = (isElysia2 ? 'global' : { as: 'global' }) as {
  as: 'global'
}

// Asked of Elysia itself: before 2.0.0-rc.13 the prereleases lose a cookie
// under another spelling next to one of the `Response`, as 1.x does.
const cookiesOfBoth = await new Elysia()
  .get('/probe', ({ set }) => {
    Reflect.set(set.headers, 'Set-Cookie', 'a=1')
    return new Response('ok', { headers: { 'set-cookie': 'b=2' } })
  })
  .handle(new Request('http://localhost/probe'))

/** A prerelease of Elysia 2 that sends fewer cookies than Elysia 2 does. */
export const losesCookies =
  isElysia2 && cookiesOfBoth.headers.getSetCookie().length < 2
