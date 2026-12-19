/**
 * The route pattern Elysia matched for a request, shared by every plugin
 * instance. Read when a record is built, from the request itself, because a
 * redacted copy of the request is a different object.
 */
const routes = new WeakMap<object, string>()

export const rememberRoute = (request: object, route: unknown): void => {
  if (typeof route === 'string' && route.length > 0) {
    routes.set(request, route)
  }
}

export const forgetRoute = (request: Request): void => {
  routes.delete(request)
}

export const routeOf = (request: object): string | undefined =>
  routes.get(request)
