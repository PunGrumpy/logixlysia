import { Elysia } from 'elysia'
import type { AnyElysia } from 'elysia'

interface Parts {
  /** Hooks the app adds before the plugin. */
  before: (app: AnyElysia) => AnyElysia
  /** Called once for each place the plugin goes. */
  plugin: () => AnyElysia
  routes: (app: AnyElysia) => AnyElysia
}

/**
 * The ways an app can hold the plugin. Elysia 1.x skips the plugin's wrap in
 * some of them, and then its hooks write the line.
 */
export const layouts: [string, (parts: Parts) => AnyElysia][] = [
  [
    'root',
    ({ before, plugin, routes }) => routes(before(new Elysia()).use(plugin()))
  ],
  [
    'aot: false',
    ({ before, plugin, routes }) =>
      routes(before(new Elysia({ aot: false })).use(plugin()))
  ],
  [
    'group',
    ({ before, plugin, routes }) =>
      before(new Elysia()).group('', group => routes(group.use(plugin())))
  ],
  [
    'guard',
    ({ before, plugin, routes }) =>
      before(new Elysia()).guard({}, guard => routes(guard.use(plugin())))
  ],
  [
    'sibling modules',
    ({ before, plugin, routes }) =>
      before(new Elysia())
        .use(new Elysia().use(plugin()).get('/sibling', () => 'ok'))
        .use(routes(new Elysia().use(plugin())))
  ],
  [
    'two plugins',
    ({ before, plugin, routes }) =>
      routes(before(new Elysia()).use(plugin()).use(plugin()))
  ],
  [
    'nested module',
    ({ before, plugin, routes }) =>
      before(new Elysia())
        .use(plugin())
        .use(routes(new Elysia().use(plugin())))
  ],
  [
    'setup plugin',
    ({ before, plugin, routes }) =>
      routes(before(new Elysia()).use(new Elysia().use(plugin())))
  ]
]
