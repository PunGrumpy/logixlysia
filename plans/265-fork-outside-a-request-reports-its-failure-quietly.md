# Plan 265: A fork outside a request reports its failure by the error's type only, rate-limited

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 1f3f0d3..HEAD -- packages/logixlysia/src/context/storage.ts packages/logixlysia/src/utils/report.ts packages/logixlysia/__tests__/plugin/fork.test.ts apps/docs/content/features/background-jobs.mdx` Any difference is a STOP condition until you have compared it with the excerpts below.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none (follows plans/253-log-fork-links-background-work-to-its-request.md, already merged)
- **Category**: security / bug
- **Planned at**: commit `1f3f0d3`, 2026-12-11

## Why this matters

`useLogger()` returns a no-op logger when no request is in scope, which includes every handler of a plugin created without `useAsyncLocalStorage: true`. Its `fork(label, fn)` still runs `fn`, and when `fn` throws it prints the raw error with `console.error`. That line carries the error's message and stack, which often hold user data (`no account for ada@x.io`, a token in a URL). It skips `autoRedact`, `redactPatterns`, `config.onError`, a JSON console and `useTransportsOnly`, and it is not rate-limited, so a failing fork in a hot path floods stderr. Every other internal failure in the package goes through the shared rate-limited reporter.

After this plan, the failure prints one stderr line, at most once every five seconds, naming the label and the error's type, plus how to get the full error logged:

```
[logixlysia] log.fork() outside a request failed: 'send-email' threw TypeError. Run it inside a request with useAsyncLocalStorage: true, or with plugin.runJob(), to log the error.
```

The returned promise still resolves and never rejects, as documented for `fork`.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

**The no-op fork**, `src/context/storage.ts:24-45`:

```ts
const runOutsideRequest = async (
  fn: (log: RequestScopedLogger) => unknown
): Promise<void> => {
  try {
    await fn(noopRequestLogger)
  } catch (error) {
    console.error('[logixlysia] log.fork() outside a request failed:', error)
  }
}

export const noopRequestLogger: RequestScopedLogger = {
  ...
  fork: (label, fn) => {
    assertForkArguments(label, fn)
    return runOutsideRequest(fn)
  },
```

**The shared reporter**, `src/utils/report.ts:10-33`. `createErrorReporter(sink, label)` returns `(error, onError?) => void`. With `onError` it calls the hook with `{ error, sink }`. Without it, it prints `console.error(`[logixlysia] ${label}:`, error)` at most once per 5000 ms per reporter. Users: `src/output/index.ts:13` (transport), `src/context/enrich.ts:10` (enricher), `src/index.ts:68` (shutdown), `src/logger/emit.ts:144` (format).

**A fork inside a request**, `src/index.ts:1043-1067` (`forkJob`): a throw becomes the job's `500` line, written through the plugin's pipeline, so redaction, `onError` and `useTransportsOnly` apply. Outside a request there is no plugin, no options and no pipeline: the no-op logger is module-global and shared by every plugin instance.

**The existing test**, `__tests__/plugin/fork.test.ts:454-484`, `describe('useLogger().fork() outside a request')`. Its second test asserts the raw `Error` object is the second `console.error` argument; this plan replaces it.

## Decision

The no-op logger cannot know which plugin's `onError` or redaction to use (there may be several, or none), so neither can apply. Options considered:

1. Keep printing the error, through the rate-limited reporter. Still leaks message and stack.
2. Print nothing. Hides a failing background job.
3. Print the label and the error's type (`error.name`, or `typeof` for a non-Error), never the message or stack, through `createErrorReporter`, and say how to get it logged properly. Chosen: no user-controlled text reaches stderr, the failure stays visible, and the rate limit matches every other internal report. No public type changes, because `onError` is never passed here, so the reporter's `sink` argument is never read; the code passes `'format'` to satisfy the type rather than widen the public `SinkErrorContext['sink']` union for a value no hook can ever receive.

The line also prints under `NODE_ENV=production`; unlike the fallback warning in the same file, it reports a real failure.

## Commands you will need

| Purpose | Command (from the worktree root unless noted) | Expected |
| --- | --- | --- |
| Install | `bun install` | exit 0 |
| Focused tests | `cd packages/logixlysia && bun test __tests__/plugin/fork.test.ts` | all pass |
| Everything | `bun run check` | exit 0 |

## Scope

**In scope**: `packages/logixlysia/src/context/storage.ts`, `packages/logixlysia/__tests__/plugin/fork.test.ts`, `apps/docs/content/features/background-jobs.mdx`, `.changeset/fork-outside-a-request-reports-quietly.md` (create).

**Out of scope**: `src/utils/report.ts` and `SinkErrorContext` (public type); `forkJob` in `src/index.ts`; the fallback warning in `storage.ts`.

## Steps

### Step 1: Report through the shared reporter, type only

In `src/context/storage.ts`, import `createErrorReporter` from `../utils/report`, create `reportOutsideRequestFailure = createErrorReporter('format', 'log.fork() outside a request failed')`, pass `label` into `runOutsideRequest(label, fn)`, and in the `catch` call the reporter with the string `` `'${label}' threw ${kind}. Run it inside a request with useAsyncLocalStorage: true, or with plugin.runJob(), to log the error.` `` where `kind = error instanceof Error ? error.name : typeof error`. One comment saying why the message and stack are left out.

**Verify**: `grep -n "console.error" packages/logixlysia/src/context/storage.ts` → no match.

### Step 2: Tests on what stderr receives

Replace the second test in `describe('useLogger().fork() outside a request')` with three, each wrapping `spyConsole(['error', 'warn'])` and `setSystemTime(new Date(Date.now() + N))` (N = 6000, 12000, 18000, so each test starts past the previous one's 5 s window), reset with `setSystemTime()` and `restore()` in `finally`. Pattern: `__tests__/output/transports.test.ts:167-209`.

1. A `TypeError('no account for ada@x.io')` from fork `send-email`: one `console.error` call; joined arguments contain `log.fork() outside a request failed` and `'send-email' threw TypeError`, and contain neither `ada@x.io` nor `fork.test.ts` (no stack).
2. A rejected string `'token=abc123 expired'`: one call, contains `'sync' threw string`, not `abc123`. Reject through a module-level `const rejectWith = (reason: unknown): Promise<never> => Promise.reject(reason)`; a literal `Promise.reject('...')` or `throw '...'` fails lint (`prefer-promise-reject-errors`, `no-throw-literal`).
3. Three failing forks under one `Promise.all` (an `await` in a loop fails `no-await-in-loop`), each given a module-level `failDown` that throws `new Error('down')`: exactly one call.

**Verify**: focused tests pass; with `src/context/storage.ts` restored from `origin/main`, these three fail.

### Step 3: Docs and changeset

Add a bullet to the `log.fork` list in `apps/docs/content/features/background-jobs.mdx` saying a fork with no request in scope runs `fn`, writes no line, and on failure prints one stderr line naming the label and the error's type, never its message or stack, at most once every five seconds. Add a `patch` changeset in plain words.

**Verify**: `bun run check` → exit 0.

## Done criteria

- [ ] `bun run check` exits 0
- [ ] The three new tests fail on `origin/main`'s `storage.ts` and pass on the branch
- [ ] `git diff --stat origin/main...HEAD` lists only the in-scope files

## STOP conditions

- `storage.ts` no longer prints the raw error (already fixed).
- Making this work seems to need a new `SinkErrorContext['sink']` value or another public type change.
- `bun run check` fails twice for a reason unrelated to this change.

## Maintenance notes

- If the no-op logger ever learns about a plugin instance (for example a single registered default), route this failure through that plugin's `onError` and pipeline instead, like `forkJob`.
- The message names `useAsyncLocalStorage` and `plugin.runJob()`; update it if either is renamed.
