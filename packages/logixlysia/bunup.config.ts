import { rm } from 'node:fs/promises'
import path from 'node:path'
import { defineConfig } from 'bunup'
import type { BunupPlugin } from 'bunup'
import { copy } from 'bunup/plugins'

const OUT_DIR = 'dist'

// bunup starts its own clean without awaiting it, so on Bun 1.4 the rm races
// the build and deletes files it just wrote (ENOENT on dist/index.js). bunup
// awaits onBuildStart hooks before building, so the clean runs here instead.
// Switch back to `clean: true` once bunup awaits its own clean.
const cleanOutDirBeforeBuild: BunupPlugin = {
  hooks: {
    onBuildStart: async () => {
      await rm(path.join(import.meta.dir, OUT_DIR), {
        force: true,
        recursive: true
      })
    }
  },
  name: 'clean-out-dir-before-build'
}

const config = defineConfig({
  clean: false,
  dts: true,
  entry: [
    'src/index.ts',
    'src/otel.ts',
    'src/enrichers.ts',
    'src/ai.ts',
    'src/axiom.ts',
    'src/hyperdx.ts',
    'src/sentry.ts',
    'src/posthog.ts',
    'src/otlp.ts',
    'src/datadog.ts',
    'src/better-stack.ts',
    'src/loki.ts',
    'src/clickhouse.ts',
    'src/desertant.ts',
    'src/http.ts',
    'src/errors.ts',
    'src/testing.ts'
  ],
  external: ['elysia', 'chalk', 'pino', 'pino-pretty', './load-pino.cjs'],
  format: ['esm'],
  minifyIdentifiers: true,
  minifySyntax: true,
  // Elysia 1.x awaits a hook when a call follows `return` or `=>` in its text
  // with no space between. Node keeps the text as it is in the file.
  minifyWhitespace: false,
  name: 'Logixlysia',
  outDir: OUT_DIR,
  plugins: [cleanOutDirBeforeBuild, copy('src/logger/load-pino.cjs')],
  // Pin the entry root: with 9+ entries Bun.build's inferred common root
  // nests output under dist/src/, breaking the flat dist/*.js exports paths.
  sourceBase: './src',
  sourcemap: 'none'
})

export default config
