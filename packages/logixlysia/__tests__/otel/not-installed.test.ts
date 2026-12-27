import { afterAll, expect, mock, test } from 'bun:test'
import * as nodeModule from 'node:module'
import { getOtelApi, resetOtelApi } from '../../src/helpers/otel-api'

const real = { ...nodeModule }
const resolved = mock(() => {
  throw new Error("Cannot find module '@opentelemetry/api'")
})

afterAll(async () => {
  await mock.module('node:module', () => real)
  resetOtelApi()
})

test('an app without OpenTelemetry has no API, and is asked once', async () => {
  await mock.module('node:module', () => ({
    ...real,
    createRequire: () => resolved
  }))
  resetOtelApi()

  expect(getOtelApi()).toBeNull()
  expect(getOtelApi()).toBeNull()
  expect(resolved).toHaveBeenCalledTimes(1)
})
