// Worst-case data for the hero terminal, for the dev-only /dev/hero page.
// Every value is something logixlysia really prints or a maintainer could
// plausibly put in the demo: long REST paths, encoded non-Latin slugs,
// sub-millisecond and multi-second durations, 2xx through 5xx statuses.
import type { HeroRequest } from './hero-requests'

export const worstService = 'payments-reconciliation-worker-eu-central-1'

export const worstVersion = '7.0.0-next.12'

export const worstRequests: HeroRequest[] = [
  {
    durationMs: 0.42,
    method: 'GET',
    path: '/api/v2/organizations/northwind-industries-holdings/members/8623487f-c151-4ccb-ae83-3d708e541e39/permissions',
    status: 200,
    time: '09:59:59.999'
  },
  {
    durationMs: 0,
    method: 'GET',
    path: '/health',
    status: 200,
    time: '10:00:00.003'
  },
  {
    durationMs: 1,
    method: 'OPTIONS',
    path: '/api/v2/checkout',
    status: 204,
    time: '10:00:00.118'
  },
  {
    durationMs: 3,
    method: 'DELETE',
    path: '/users/42',
    status: 404,
    time: '10:00:01.020'
  },
  {
    durationMs: 12_400,
    method: 'POST',
    path: '/checkout',
    status: 503,
    time: '10:00:02.774'
  },
  {
    durationMs: 1284,
    method: 'GET',
    path: '/blog/%E0%B8%AA%E0%B8%A7%E0%B8%B1%E0%B8%AA%E0%B8%94%E0%B8%B5-elysia',
    sampled: true,
    status: 200,
    time: '10:00:03.501'
  },
  {
    durationMs: 2,
    method: 'HEAD',
    path: '/docs/r&d/<draft>',
    status: 304,
    time: '10:00:04.090'
  },
  {
    durationMs: 7,
    method: 'PATCH',
    path: '/api/v2/settings',
    status: 200,
    time: '10:00:04.512'
  }
]

export const oneRequest: HeroRequest[] = [
  {
    durationMs: 38,
    method: 'POST',
    path: '/auth/login',
    status: 201,
    time: '10:24:32.108'
  }
]

const methods = ['GET', 'GET', 'GET', 'POST', 'PUT', 'DELETE']
const paths = [
  '/',
  '/health',
  '/users/42',
  '/auth/login',
  '/orders/1093',
  '/health'
]

// Forty lines: what the panel looks like if someone grows the demo.
export const longRequests: HeroRequest[] = Array.from(
  { length: 40 },
  (_, i) => ({
    durationMs: (i * 37) % 90,
    method: methods[i % methods.length] ?? 'GET',
    path: paths[i % paths.length] ?? '/',
    sampled: i % 10 === 0,
    status: 200,
    time: `10:10:${String(i).padStart(2, '0')}.${String((i * 131) % 1000).padStart(3, '0')}`
  })
)
