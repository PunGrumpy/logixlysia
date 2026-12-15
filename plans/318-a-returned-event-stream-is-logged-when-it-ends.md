# Plan 318: A returned event stream (SSE, NDJSON, AI UI message stream) is logged when its body ends

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git fetch origin && git diff --stat 612274d5..origin/main -- packages/logixlysia/src/index.ts packages/logixlysia/__tests__/plugin packages/logixlysia/__tests__/ai/middleware.test.ts apps/docs/content/integrations/ai.mdx apps/docs/content/features/formatting.mdx` `src/index.ts` belongs to another work stream this round and is likely to have changed. Compare every "Current state" excerpt against the live code. A change elsewhere in the file is fine; a change to `wrapFetch`'s `settle`, `finishRequest`, `RequestRecord` or `isEventStream` is a STOP condition.

## Status

- **Priority**: P3
- **Effort**: M
- **Risk**: MED (changes when the access line of three kinds of streamed response is written, and its `durationMs`)
- **Depends on**: none. Plan 317 edits other sections of `apps/docs/content/integrations/ai.mdx`; if it merged first, merge `origin/main` and keep both edits.
- **Category**: direction
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

A handler that returns a `Response` whose body streams, such as server-sent events, an NDJSON feed, or the AI SDK's `toUIMessageStreamResponse()` that `useChat` reads, is logged as soon as the plugin gets the `Response`, before the first byte of the body is produced. The access line's `durationMs` is the time to the headers, not the time to finish. A stream that fails half-way is logged as a clean `200`. Context merged while the stream runs misses the line. AI usage arrives after the line, so the middleware writes a second `ai call finished` line that a sink has to join back by request id (`apps/docs/content/integrations/ai.mdx:96-100`). A generator handler and Elysia 2's `sse()` already hold the line until the body ends; a returned stream is the one case left over.

An earlier pass rejected "Holding the access line until a `Response` body ends" because it "risks zero-copy file responses (inferred)" (`plans/README.md:1023`). This plan answers that objection by gating on the response's headers before the body is touched at all: only `content-type: text/event-stream`, `content-type: application/x-ndjson`, or the AI SDK's `x-vercel-ai-ui-message-stream` header, and never with a `content-encoding`. A `Bun.file()` response gets its type from the file name, and Bun 1.3.14 and 1.4.4 give `.ndjson`, `.jsonl` and `.sse` files `application/octet-stream` or a vendor type, never one of these, so a file response is never wrapped and its `body` getter is never read. JSON, HTML, text, and `toTextStreamResponse()`'s `text/plain` stream are unchanged.

After this plan such a response is logged once, when its body ends, is cancelled, or fails, or when the request is aborted while the body waits. The line carries the real duration, the error the body failed with, and anything merged while it ran, AI usage included.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

**Prototype, run at `612274d5`** with exactly the code in Step 2:

- Bun 1.3.14 and Elysia 1.4.32: `__tests__/plugin`, `__tests__/ai`, `__tests__/integration` → 529 pass, 0 fail; the whole suite → 0 fail apart from tests unrelated to this change. A `toUIMessageStreamResponse()` route wrote one line with `ai.calls: 1`; an SSE body that failed on its third pull wrote one `ERROR` line `boom` with status 200 and `durationMs` 122; a body the client cancelled wrote one line; a real `Bun.serve` request aborted by the client wrote one line.
- Bun 1.4.4 and Elysia 2.0.0-rc.9: `__tests__/plugin`, `__tests__/ai`, `__tests__/integration`, `__tests__/context` → 542 pass, 9 skip, 0 fail, with the same four results.
- Node 22.24.0 and Elysia 1.4.32 through `@elysiajs/node`, built `dist`: an SSE route of three 50 ms chunks wrote one line with `durationMs` 206 after the body ended. `scripts/node-smoke.mjs` passed.
- `bun x tsc --noEmit` exited 0 and `ultracite check` passed on the changed file.

**The record**, `src/index.ts:213-222`:

```ts
interface RequestRecord {
  error?: unknown
  phase: 'open' | 'streaming' | 'closed'
  scopeOpen: boolean
  seenByWrap: boolean
  setHeaders?: Record<string, string | number>
  startedAt: bigint
  streamPulled: boolean
  streamStatus?: number
}
```

**Helpers next to it**, `src/index.ts:238-246`:

```ts
const responseStatus = (response: unknown): number =>
  response instanceof Response ? response.status : DEFAULT_STATUS

const isEventStream = (response: unknown): boolean =>
  response instanceof Response &&
  (response.headers.get('content-type')?.startsWith('text/event-stream') ??
    false)

const ITERATOR_METHODS = new Set(['next', 'return', 'throw'])
```

**`finishRequest`**, `src/index.ts:788-800` (start). It returns at once for a closed record, so calling it twice writes one line; a recorded `error` on a request that was answered makes an `ERROR` line through `logger.handleHttpError` (`:836-837`):

```ts
  const finishRequest = (
    request: Request,
    record: RequestRecord,
    givenStatus: number,
    responseHeaders?: Headers
  ): void => {
    if (record.phase === 'closed') {
      return
    }
    const status = upgradedRequests.has(request)
      ? SWITCHING_PROTOCOLS_STATUS
      : givenStatus
    record.phase = 'closed'
```

The `ai` middleware writes its late line only when `LINE_SETTLED` says the record is closed (`src/index.ts:673-676`, `records.get(request)?.phase === 'closed'`), so a line that is still open receives the usage through `mergeContext` instead.

**The generator path to mirror**, `src/index.ts:865-899` (`wrapStream`): it registers `request.signal.addEventListener('abort', onAbort, { once: true })` so "a client that disconnects while the source awaits its next value" still gets a line, removes the listener when the body settles, and records a body failure in `record.error` (`wrapAsyncStream`, `:328-330`).

**Where the line of a returned `Response` is written**, `src/index.ts:1077-1116` (`wrapFetch`), the end of `settle`:

```ts
        if (
          record.phase === 'streaming' &&
          (record.streamPulled ||
            (buildsSseBeforePull && isEventStream(response))) &&
          record.error === undefined
        ) {
          // The body is still being produced; the stream wrapper finishes it.
          // ...
          record.streamStatus = responseStatus(response)
          return response
        }
        finishRequest(
          request,
          record,
          responseStatus(response),
          response instanceof Response ? response.headers : undefined
        )
        return response
      }
```

Generator bodies and Elysia 2 `sse()` return in the first branch, so the new code, placed just before the final `finishRequest`, never sees them.

**The hook path** (`aot: false`, a plugin inside `group()` or `guard()`): the wrap never sees the request and `onAfterHandle` writes the line (`:1175-1188`). This plan does not change it; it is the same deferral as for generators on that path (`plans/README.md:509`).

**AI SDK header**: `ai` 7 (`node_modules/ai/dist/index.js:2638-2643`) sends `content-type: text/event-stream`, `cache-control: no-cache`, `connection: keep-alive`, `x-vercel-ai-ui-message-stream: v1`, `x-accel-buffering: no` from `toUIMessageStreamResponse()`. `toTextStreamResponse()` sends `text/plain; charset=utf-8`.

**Tests to model after**: `__tests__/plugin/final-line.test.ts` `createCaptureTransport` (`:18-31`), `recordAt` (`:33-43`), `run` (`:51-61`), `times a streamed response until its body ends` (`:274-286`), `logs an error line when a streamed body throws` (`:288-306`), `writes the line when the client disconnects while the generator waits` (`:894-916`), `writes the line once when the client disconnects after the stream ended` (`:918-933`). Helpers: `../_helpers/sleep`, `../_helpers/wait-for` (polls up to 1 s), `../_helpers/never-settles`, `../_helpers/elysia` (`isElysia2`). AI: `__tests__/ai/middleware.test.ts` `toTextStreamResponse writes the usage after the access line` (`:311-333`) must keep passing unchanged.

**Docs this changes**:

- `apps/docs/content/integrations/ai.mdx:91-102`, `## Which line carries them`: the table row ``| `toTextStreamResponse()` | Access line, then `ai call finished` with `ai` |`` and the paragraph "A returned `Response` writes its access line before the stream ends. The usage arrives too late for that line, so the middleware writes its own at `INFO`. Each late call writes one, carrying the request's totals so far."
- `apps/docs/content/features/formatting.mdx:41`, the sentence "A `Response` with a streaming body, or a generator whose first value is a `ReadableStream`, is logged when the response is created."

Repo conventions that apply here:

- CI pins Bun 1.3.14 and runs a second job on Elysia `rc` (2.0.0-rc.9 today) with Bun 1.4.5 (`.github/workflows/validate.yml`, job `elysia-2`, which installs it with `bun add --dev "elysia@$VERSION" "exact-mirror@^1.2.7"` in `packages/logixlysia`). Another job serves requests on Node 22 (`scripts/node-smoke.mjs`).
- Lint is Ultracite (oxlint + oxfmt). Never disable a rule or edit lint config. A callback parameter named `error` trips `promise(prefer-await-to-callbacks)`; the code below names it `thrown`.
- Comments only for a non-obvious why; never an issue number, plan number or change story.
- `turbo` may append to the root `AGENTS.md`; never commit that.
- The reference library this project is compared with may be named only on `apps/docs/content/comparison.mdx` and `apps/docs/content/migration-from-*.mdx`. Do not name it anywhere else: code, comments, tests, commits, the changeset, docs, PR text.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| New tests | `cd packages/logixlysia && bun test __tests__/plugin/streamed-response.test.ts` | all pass |
| Plugin and AI suites | `cd packages/logixlysia && bun test __tests__/plugin __tests__/ai __tests__/integration __tests__/context` | 0 fail |
| Build | `cd packages/logixlysia && bun run build` | exit 0 |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Everything | `bun run check` (repo root) | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/index.ts` (two module-level helpers near `isEventStream`, one function next to `wrapFetch`, and four lines in `settle`)
- `packages/logixlysia/__tests__/plugin/streamed-response.test.ts` (create)
- `packages/logixlysia/__tests__/ai/middleware.test.ts` (one new test)
- `apps/docs/content/integrations/ai.mdx` (section `## Which line carries them` only)
- `apps/docs/content/features/formatting.mdx` (the one sentence at `:41`)
- `.changeset/streamed-response-logged-when-it-ends.md` (create)

**Out of scope** (do NOT touch):

- The hook path (`onAfterHandle`, `onAfterResponse`, `finishUnwrapped`): `aot: false`, `group()` and `guard()` keep writing the line when the handler returns.
- `text/plain` streams, including `toTextStreamResponse()`: no header says they are live, and widening the gate is what the zero-copy objection was about.
- Any response with `content-encoding`.
- The generator path (`wrapStream`, `wrapAsyncStream`, `wrapSyncStream`, `settleStream`).
- A `ttfbMs` field for the time to first byte: a separate decision.
- `src/ai.ts`: its late line still fires for responses this plan does not hold.
- `apps/docs/content/comparison.mdx` and `apps/docs/content/migration-from-*.mdx`: another work stream owns them this round. Their AI rows mention the late line; note it in your report instead.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`, lint config.

## Git workflow

- Branch `improve/p20b-318-streamed-response-line` from `origin/main`.
- Atomic Conventional Commits, lower case after the colon, a body that says why. Example from this repo: `feat(adapters): send buffered entries before a script exits`.
- NO attribution of any kind: no `Co-Authored-By`, no "Generated with", no mention of AI agents, assistants, plans or plan numbers, in commits or PR text. (The AI SDK is a subject of this change; naming it is fine.)
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config. The failing tests go in the same commit as the change.
- `src/index.ts` is being changed by another work stream. Before you push or a pull request is opened, run `git fetch origin && git merge origin/main` (a merge, never a rebase or force-push), resolve conflicts by keeping both sides' intent, and run `bun run check` again.
- Do not push and do not open a pull request unless your dispatcher tells you to. If you open one, open it ready for review with a `type(scope): subject` title.

## Steps

### Step 1: Write the failing tests

Create `__tests__/plugin/streamed-response.test.ts`. Copy `createCaptureTransport` and `recordAt` from `final-line.test.ts:18-43` (they are not exported). Use this body helper:

```ts
const encoder = new TextEncoder()

/** A body that sends `chunks` with `gapMs` between them, then ends or fails. */
const chunked = (
  chunks: string[],
  gapMs: number,
  failWith?: Error
): ReadableStream<Uint8Array> => {
  let sent = 0
  return new ReadableStream<Uint8Array>({
    pull: async controller => {
      await sleep(gapMs)
      if (sent < chunks.length) {
        controller.enqueue(encoder.encode(chunks[sent] ?? ''))
        sent += 1
      } else if (failWith) {
        controller.error(failWith)
      } else {
        controller.close()
      }
    }
  })
}
```

Tests (each builds `new Elysia().use(logixlysia(options))` with one route):

1. `an event-stream response is logged when its body ends` — route returns `new Response(chunked(['data: a\n\n', 'data: b\n\n'], 20), { headers: { 'content-type': 'text/event-stream' } })`. After `app.handle(...)` resolves, expect `transport` not called. Read `await response.text()`, `waitFor(() => transport.mock.calls.length >= 1)`. Expect one call, `INFO`, status 200, `durationMs` ≥ 50, body `data: a\n\ndata: b\n\n`.
2. `an NDJSON response is logged when its body ends` — same with `application/x-ndjson` and chunks `'{"n":1}\n'`, `'{"n":2}\n'`.
3. `a response with the UI message stream header is held whatever its content type` — `content-type: text/plain`, header `x-vercel-ai-ui-message-stream: v1`. Expect no line before the body is read, one after.
4. `a body that fails is logged as an error with the status the client got` — `chunked(['data: a\n\n'], 10, new Error('mid'))`. Read with `response.text().catch(() => '')`. Expect one call, level `ERROR`, message `mid`, status 200, `meta.error?.message` `mid`.
5. `a body the client cancels is logged once, at the cancel` — `chunked` with 1000 chunks and 10 ms gaps. Read one chunk with a reader, expect no line, `await reader.cancel()`, `waitFor`, expect one call; `sleep(30)` and expect still one.
6. `a request aborted while the body waits is logged` — body `new ReadableStream({ pull: async controller => { controller.enqueue(encoder.encode('data: a\n\n')); await neverSettles() } })`; request with an `AbortController` signal; read one chunk, `sleep(20)`, expect no line, `controller.abort()`, `waitFor`; expect one call with `durationMs` ≥ 15.
7. `an abort after the body ended adds no second line` — as test 1 with an `AbortController`; read the whole body, abort, `waitFor`, `sleep(30)`; expect exactly one call.
8. `context merged while the body runs reaches the line` — handler `({ log }) => new Response(new ReadableStream({ pull: async c => { await sleep(10); log.mergeContext({ streamed: true }); c.enqueue(encoder.encode('data: a\n\n')); c.close() } }), { headers: { 'content-type': 'text/event-stream' } })`. Expect the one line's `meta.context?.streamed` to be `true`.
9. `an encoded event stream is logged at once` — `content-type: text/event-stream`, `content-encoding: gzip`, body `new ReadableStream({ pull: () => neverSettles() })`. Expect one call right after `app.handle(...)` resolves (`waitFor` then count), without reading the body.
10. `a file response is logged at once and sent unchanged` — route returns `Bun.file(import.meta.path)`. Expect one call right after `app.handle` resolves, then `await response.text()` to equal `await Bun.file(import.meta.path).text()`.
11. `a JSON response is logged at once` — route returns `{ ok: true }`; one call before the body is read.
12. `with aot: false the hooks still write one line` — `new Elysia({ aot: false })`, route as in test 1. Read the body, `waitFor`, `sleep(30)`; expect exactly one call (when it is written is unchanged and not asserted).

In `__tests__/ai/middleware.test.ts`, after the `toTextStreamResponse` test (`:311-333`), add:

13. `toUIMessageStreamResponse writes the usage on the access line` — `capturingPlugin()`, route `({ log }) => streamText({ model: wrapped(log), prompt: 'x' }).toUIMessageStreamResponse()`. Read `await response.text()`, `waitFor(() => lines.length > 0)`, `sleep(30)`. Expect exactly one line, status 200, message `''`, and `ai` matching `{ calls: 1, inputTokens: 12, outputTokens: 5 }`.

Leave `toTextStreamResponse writes the usage after the access line` exactly as it is.

**Verify**: `cd packages/logixlysia && bun test __tests__/plugin/streamed-response.test.ts __tests__/ai/middleware.test.ts` → on today's source tests 1, 2, 3, 4, 5, 6, 8 and 13 fail (the line is written before the body, so "no line yet" or the error, context and `ai` checks fail; 13 sees two lines); 7, 9, 10, 11 and 12 pass. Keep the list of failing names for the report.

### Step 2: Hold the line of a live stream until its body ends

In `src/index.ts`, after `isEventStream` (`:241-244`) and before `ITERATOR_METHODS`, add:

```ts
/** Set by the AI SDK's `toUIMessageStreamResponse()`. */
const UI_MESSAGE_STREAM_HEADER = 'x-vercel-ai-ui-message-stream'

/**
 * The body of a response sent as a live stream of events, whose end is the
 * end of the request. Only the headers are read first: a file, JSON or HTML
 * response never matches, and its body is never touched, so the runtime
 * still sends it as it does today. An encoded body is left alone because
 * re-wrapping it can hand the client decoded bytes.
 */
const liveStreamBody = (
  response: Response
): ReadableStream<Uint8Array> | undefined => {
  const { headers } = response
  if (headers.has('content-encoding')) {
    return
  }
  const type = headers.get('content-type')?.toLowerCase() ?? ''
  const live =
    type.startsWith('text/event-stream') ||
    type.startsWith('application/x-ndjson') ||
    headers.has(UI_MESSAGE_STREAM_HEADER)
  if (!live) {
    return
  }
  const { body } = response
  return body && !body.locked ? body : undefined
}

/**
 * Passes `body` through unchanged and calls `onEnd` once, when it ends,
 * fails or is cancelled.
 */
const observeBody = (
  body: ReadableStream<Uint8Array>,
  onEnd: (thrown?: unknown) => void
): ReadableStream<Uint8Array> => {
  const reader = body.getReader()
  let ended = false
  const end = (thrown?: unknown): void => {
    if (!ended) {
      ended = true
      onEnd(thrown)
    }
  }
  return new ReadableStream<Uint8Array>({
    cancel: async reason => {
      try {
        await reader.cancel(reason)
      } finally {
        end()
      }
    },
    pull: async controller => {
      let next: Awaited<ReturnType<typeof reader.read>>
      try {
        next = await reader.read()
      } catch (error) {
        end(error)
        controller.error(error)
        return
      }
      if (next.done) {
        end()
        controller.close()
        return
      }
      controller.enqueue(next.value)
    }
  })
}
```

Inside the plugin factory, right before `const wrapFetch =` (`:1077`), add:

```ts
/**
 * Holds the line of a returned live stream until its body ends, so the
 * line has the real duration, an error the stream failed with, and what
 * was merged while it ran.
 */
const finishWhenBodyEnds = (
  request: Request,
  record: RequestRecord,
  response: Response,
  source: ReadableStream<Uint8Array>
): Response => {
  const { headers, status, statusText } = response
  // A client that leaves while the source waits would otherwise get no
  // line until that wait settles, which may be never.
  const onAbort = (): void => {
    finishRequest(request, record, status, headers)
  }
  request.signal.addEventListener('abort', onAbort, { once: true })
  const finishOnEnd = (thrown?: unknown): void => {
    request.signal.removeEventListener('abort', onAbort)
    if (thrown !== undefined) {
      record.error ??= thrown
    }
    finishRequest(request, record, status, headers)
  }
  const body = observeBody(source, finishOnEnd)
  return new Response(body, { headers, status, statusText })
}
```

In `settle`, between the streaming branch's closing `}` and the final `finishRequest(`, add:

```ts
if (response instanceof Response) {
  const live = liveStreamBody(response)
  if (live) {
    return finishWhenBodyEnds(request, record, response, live)
  }
}
```

Do not change `record.phase` here: `finishRequest` closes it, and `LINE_SETTLED` must read "open" while the body runs.

**Verify**: `cd packages/logixlysia && bun test __tests__/plugin/streamed-response.test.ts __tests__/ai/middleware.test.ts` → 0 fail. `cd packages/logixlysia && bun test __tests__/plugin __tests__/ai __tests__/integration __tests__/context` → 0 fail. `bun run typecheck` → exit 0.

Commit: `feat(plugin): log a returned event stream when its body ends`. Body: an SSE, NDJSON or AI UI message stream response was logged before its body ran, so its duration was the time to headers, a failure mid-stream read as a clean 200, and AI usage needed a second line; only those three headers are matched, without `content-encoding`, and the body is read only after the headers match, so file and other responses are sent exactly as before.

### Step 3: Check Elysia 2 rc and Node

1. Elysia rc, if your Bun is 1.4.4 or later (`bun --version`): `cd packages/logixlysia && bun add --dev "elysia@$(npm view elysia@rc version)" "exact-mirror@^1.2.7" && bun run build && CI=true bun test __tests__/plugin __tests__/ai __tests__/integration __tests__/context`, then restore with `git checkout -- package.json ../../bun.lock && rm -rf node_modules && cd ../.. && bun install --frozen-lockfile`. **Verify**: 0 fail on rc; afterwards `git status --short` shows neither `package.json` nor `bun.lock` changed and `grep '"version"' node_modules/elysia/package.json` shows 1.4.x. With an older Bun, skip this and say in the report that the CI `elysia-2` job is the rc check.
2. Node: build, then run this file with Node 22 or later from `packages/logixlysia` (write it as `packages/logixlysia/sse-node.mjs`, run it, delete it; do not commit it):

   ```js
   import { node } from '@elysiajs/node'
   import { Elysia } from 'elysia'
   import { logixlysia } from 'logixlysia'
   const records = []
   const app = new Elysia({ adapter: node() })
     .use(
       logixlysia({
         config: {
           disableFileLogging: true,
           disableInternalLogger: true,
           showStartupMessage: false,
           transports: [
             {
               log: (level, _message, meta) =>
                 records.push({
                   level,
                   status: meta?.status,
                   durationMs: meta?.durationMs
                 })
             }
           ]
         }
       })
     )
     .get('/sse', () => {
       let n = 0
       return new Response(
         new ReadableStream({
           async pull(c) {
             await new Promise(r => setTimeout(r, 50))
             if (n++ < 3) c.enqueue(new TextEncoder().encode('data: x\n\n'))
             else c.close()
           }
         }),
         { headers: { 'content-type': 'text/event-stream' } }
       )
     })
   const listening = Promise.withResolvers()
   app.listen(3999, listening.resolve)
   await listening.promise
   const text = await (await fetch('http://127.0.0.1:3999/sse')).text()
   await new Promise(r => setTimeout(r, 100))
   console.log(JSON.stringify({ text: text.length, records }))
   process.exit(0)
   ```

   **Verify**: `cd packages/logixlysia && bun run build && node sse-node.mjs && rm sse-node.mjs` → prints `{"text":27,"records":[{"level":"INFO","status":200,"durationMs":<a number above 190>}]}`. Then `node scripts/node-smoke.mjs` from the repository root → `node smoke passed`. If the listen never resolves, check that `packages/logixlysia/node_modules/elysia` does not exist (a leftover rc install breaks `@elysiajs/node`).

### Step 4: Docs and changeset

- `apps/docs/content/integrations/ai.mdx`, `## Which line carries them` (`:91-102`): add a row after the generator row: ``| `toUIMessageStreamResponse()` | Access line with `ai`, written when the stream ends |``. Replace the paragraph at `:100` with: "A returned `Response` that streams events, `text/event-stream` (which `toUIMessageStreamResponse()` sends), `application/x-ndjson`, or any response with the `x-vercel-ai-ui-message-stream` header, writes its access line when its body ends, so the usage lands on it. Any other returned `Response`, such as `toTextStreamResponse()`'s `text/plain` stream, writes its access line before the stream ends. The usage arrives too late for that line, so the middleware writes its own at `INFO`. Each late call writes one, carrying the request's totals so far." Keep the `toTextStreamResponse()` row.
- `apps/docs/content/features/formatting.mdx:41`: replace "A `Response` with a streaming body, or a generator whose first value is a `ReadableStream`, is logged when the response is created." with "A returned `Response` with `content-type: text/event-stream` or `application/x-ndjson`, or with the AI SDK's `x-vercel-ai-ui-message-stream` header, and no `content-encoding`, is logged the same way: when its body ends, fails or is cancelled, or when the client disconnects. Any other `Response`, a file included, and a generator whose first value is a `ReadableStream`, is logged when the response is created."
- Create `.changeset/streamed-response-logged-when-it-ends.md`:

  ```md
  ---
  'logixlysia': minor
  ---

  A handler that returns a server-sent events, NDJSON or AI SDK UI message stream `Response` is now logged when the stream ends, not when the headers go out. Its `durationMs` covers the whole stream, a stream that fails is logged as an error, context merged while it runs reaches the line, and `toUIMessageStreamResponse()` usage lands on the access line instead of a second `ai call finished` line. Only those responses are held, and never one with `content-encoding`; file, JSON, HTML and plain-text responses are logged as before. Dashboards that read `durationMs` as latency on such routes now see the stream's lifetime.
  ```

**Verify**: `bun run lint` → exit 0. `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main -- . ':!apps/docs/content/comparison.mdx' ':!apps/docs/content/migration-from-*.mdx' | grep -i "$NAME"` → prints nothing.

Commit: `docs: say when a returned event stream is logged`.

### Last step: merge, then full checks

`git fetch origin && git merge origin/main` (resolve any conflict in `src/index.ts` by keeping both changes; if the conflict touches `settle` or `finishRequest`, STOP). Then `bun run format` and `bun run check` from the repository root. It must exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- Twelve tests in `__tests__/plugin/streamed-response.test.ts` and one in `__tests__/ai/middleware.test.ts`. Eight fail on `612274d5`'s source and pass after Step 2; five pin what must not change (abort after end, encoded stream, file, JSON, the hook path). Prove it by running both files after Step 1 and before Step 2 and listing the failing names.
- The existing `toTextStreamResponse` test pins that plain-text streams still get the late line.
- The whole `__tests__/plugin` and `__tests__/ai` suites run on Bun 1.3.14 locally and, through CI, on Elysia rc with Bun 1.4.5; Step 3 checks rc and Node by hand.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -n "const liveStreamBody" packages/logixlysia/src/index.ts` prints one line
- [ ] `grep -n "x-vercel-ai-ui-message-stream" packages/logixlysia/src/index.ts` prints one line
- [ ] `cd packages/logixlysia && bun test __tests__/plugin __tests__/ai` reports 0 fail, including the thirteen new tests
- [ ] Step 3's Node script printed one record with `durationMs` above 190
- [ ] `.changeset/streamed-response-logged-when-it-ends.md` exists with `'logixlysia': minor`
- [ ] `git fetch origin && git merge-base --is-ancestor origin/main HEAD && echo merged` prints `merged`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI agents, assistants or plans

## STOP conditions

Stop and report back (do not improvise) if:

- `wrapFetch`'s `settle`, `finishRequest`, `RequestRecord` or `isEventStream` differ from the excerpts (another work stream may have changed them).
- A step's verification fails twice after a reasonable fix attempt.
- Test 10 shows the file response wrapped (a line written only after the body is read), or any existing test that returns `Bun.file()` changes.
- An existing test in `__tests__/plugin/final-line.test.ts` that involves `sse()` or a generator changes result: the new branch is catching a response the generator path owns.
- Any test hangs: a body that never ends is holding a line with no abort path.
- On Elysia rc, a test that passes on 1.4 fails (report which), or the Node script prints no record.
- The change seems to need the hook path or `src/ai.ts`.

## Maintenance notes

- The access line's `durationMs` on SSE, NDJSON and UI-stream routes is now the stream's lifetime. Latency dashboards and slow-request thresholds (`slowThreshold`) on those routes will move; the changeset says so.
- An hour-long SSE connection writes its line at close. If the process dies first, the line is lost; a generator handler has the same property today.
- Each held body costs one pass-through `ReadableStream`. A user who sets `content-type: application/x-ndjson` on a `Bun.file()` response by hand gets it wrapped and loses the zero-copy send; nothing else does.
- If the AI SDK renames its header, `toUIMessageStreamResponse()` is still held through its `text/event-stream` type.
- The comparison and migration pages describe the late `ai call finished` line for streamed responses (`apps/docs/content/comparison.mdx:22`, and the migration page's AI section). They are owned by another work stream this round; tell your dispatcher they need a sentence once this merges.
- Deferred: the hook path (`aot: false`, `group()`, `guard()`), and a `ttfbMs` field so time to first byte stays visible.
