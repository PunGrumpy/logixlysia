import { describe, expect, test } from 'bun:test'
import { levelForStatus as packageLevelForStatus } from '../../../packages/logixlysia/src/helpers/status'
import { formatDuration as packageFormatDuration } from '../../../packages/logixlysia/src/logger/create-logger'
import {
  countLabel,
  dropReason,
  formatDuration,
  jsonLine,
  levelForStatus,
  prettyLine
} from '../components/home/hero-format'

// The hero copies these rules so the browser bundle stays free of Node and
// Elysia; these cases fail the moment the package changes them.
describe('hero terminal matches logixlysia', () => {
  test('formats durations the same way', () => {
    for (const ms of [
      0, 0.42, 1, 3, 499.6, 812, 999, 1000, 1240, 1284, 9999, 12_400, 60_000
    ]) {
      expect(formatDuration(ms)).toBe(packageFormatDuration(ms))
    }
  })

  test('picks the same level for each status', () => {
    for (const status of [101, 200, 204, 304, 399, 400, 404, 499, 500, 503]) {
      expect(levelForStatus(status)).toBe(packageLevelForStatus(status))
    }
  })
})

describe('prettyLine', () => {
  const request = {
    durationMs: 1284,
    method: 'get',
    path: '/r&d/<x>',
    status: 404,
    time: '10:00:00.000'
  }

  test('escapes the path and badges a very slow request', () => {
    const html = prettyLine(request, 'api')
    expect(html).toContain('/r&#38;d/&#60;x&#62;')
    expect(html).toContain('1.3s')
    expect(html).toContain('⚡ slow')
  })

  test('leaves the badge off below a second', () => {
    expect(prettyLine({ ...request, durationMs: 812 }, 'api')).not.toContain(
      '⚡'
    )
  })
})

const requestOf = (path: string, status: number): unknown => {
  const html = jsonLine(
    { durationMs: 3, method: 'get', path, status, time: '10:00:00.000' },
    '2026-11-12',
    'api',
    'id-1'
  )
  const text = html
    .slice(html.indexOf('>') + 1, html.lastIndexOf('<'))
    .replaceAll('&#34;', '"')
  return JSON.parse(text).request
}

describe('jsonLine', () => {
  test('carries the matched route, as the package does', () => {
    expect(requestOf('/users/42', 200)).toEqual({
      method: 'GET',
      route: '/users/:id',
      url: 'http://localhost/users/42'
    })
    expect(requestOf('/checkout', 500)).toMatchObject({ route: '/checkout' })
  })

  test('leaves the route off a 404', () => {
    expect(requestOf('/nope', 404)).toEqual({
      method: 'GET',
      url: 'http://localhost/nope'
    })
  })
})

describe('dropReason', () => {
  const base = {
    durationMs: 3,
    method: 'GET',
    path: '/users/42',
    time: '10:00:00.000'
  }

  test('never samples out a warning or an error', () => {
    expect(dropReason({ ...base, status: 404 }, false, true)).toBe('')
    expect(dropReason({ ...base, status: 503 }, false, true)).toBe('')
    expect(dropReason({ ...base, status: 200 }, false, true)).toBe(
      'sampled out'
    )
  })
})

describe('countLabel', () => {
  test('agrees with the count', () => {
    expect(countLabel(1, 1)).toBe('1 of 1 request written')
    expect(countLabel(2, 6)).toBe('2 of 6 requests written')
    expect(countLabel(0, 0)).toBe('No requests yet')
  })
})
