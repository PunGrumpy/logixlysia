// The requests the hero's terminal replays. The level comes from the status,
// as in logixlysia; `sampled` marks the request that wins the 10% INFO
// head-sampling roll when sampling is switched on.
export interface HeroRequest {
  durationMs: number
  method: string
  path: string
  sampled?: boolean
  status: number
  time: string
}

export const heroService = 'api-server'

// The day the JSON preset's timestamps fall on.
export const heroDate = '2026-11-12'

export const heroRequests: HeroRequest[] = [
  {
    durationMs: 3,
    method: 'GET',
    path: '/',
    status: 200,
    time: '10:24:31.804'
  },
  {
    durationMs: 0,
    method: 'GET',
    path: '/health',
    status: 200,
    time: '10:24:31.990'
  },
  {
    durationMs: 38,
    method: 'POST',
    path: '/auth/login',
    sampled: true,
    status: 201,
    time: '10:24:32.108'
  },
  {
    durationMs: 12,
    method: 'GET',
    path: '/users/42',
    status: 200,
    time: '10:24:32.611'
  },
  {
    durationMs: 0,
    method: 'GET',
    path: '/health',
    status: 200,
    time: '10:24:32.990'
  },
  {
    durationMs: 1240,
    method: 'POST',
    path: '/checkout',
    status: 500,
    time: '10:24:33.912'
  }
]
