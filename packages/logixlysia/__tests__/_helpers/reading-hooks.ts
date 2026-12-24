import { expect } from 'bun:test'
import { Elysia } from 'elysia'
import type { AnyElysia } from 'elysia'

/**
 * Hooks that read what those of the plugin read. Elysia treats a body as the
 * hooks of the app ask for: 2.x gives one that reads it a copy of the stream.
 */
export const readingHooks = (): AnyElysia =>
  new Elysia()
    .onAfterHandle({ as: 'global' }, ({ response, responseValue, set }) => {
      expect([response, responseValue, set]).toHaveLength(3)
    })
    .onAfterResponse({ as: 'global' }, ({ response, responseValue, set }) => {
      expect([response, responseValue, set]).toHaveLength(3)
    })
