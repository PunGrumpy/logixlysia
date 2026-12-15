# Plan 313: The Sentry Issues stack parser skips long lines and keeps at most 50 frames

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 612274d5..HEAD -- packages/logixlysia/src/sentry.ts packages/logixlysia/__tests__/adapters/sentry.test.ts apps/docs/content/adapters/sentry.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition. Plan 320 changes the user id lines of `sentry.ts` (around lines 240 and 297); a difference only there is expected.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: perf
- **Planned at**: commit `612274d5`, 2026-12-15

## Why this matters

With `issues: true`, the Sentry adapter turns each server error into an error event and parses the error's `stack` into frames with one regular expression per line. On a line that is not a frame, the expression's two lazy groups backtrack in time quadratic in the line's length. A stack starts with `name: message`, so a newline in an error message becomes a line the expression reads, and messages built from request input are common (`throw new Error(\`bad payload: ${body}\`)`).

Measured at `612274d5` on the whole `createSentryTransport({ issues: true })` path, with a message line shaped `'    at ' + 'x ('.repeat(n)`: `flush()` took 59 ms at 16 KB, 105 ms at 32 KB and 395 ms at 64 KB. That time blocks the event loop while the event body is built, so every request in flight stalls with it; at 128 KB it is about 1.6 s.

After this plan the parser skips any line longer than 1024 characters and stops after the 50 innermost frames. Both numbers are the limits Sentry's own JavaScript SDK uses: its `createStackParser` caps a line at 1024 characters ("Huge strings can result in hangs/Denial of Service"), and `STACKTRACE_FRAME_LIMIT` is 50 (https://github.com/getsentry/sentry-javascript/blob/develop/packages/core/src/utils/stacktrace.ts). Sentry's SDK truncates such a line instead of skipping it; a truncated line loses its trailing `:line:column`, so it would not parse as a frame here either, and skipping it gives the same frames without running the expression.

## Current state

Paths that start with `src/` or `__tests__/` are relative to `packages/logixlysia/`.

- `src/sentry.ts`: the expression (lines 26-28), `parseStack` (lines 104-131), its one caller `eventEnvelope` (line 233).
- `__tests__/adapters/sentry.test.ts`: `describe('logixlysia/sentry issues', ...)` at line 490, the helper `sentWithIssues` (line 471), `eventEnvelopes` (line 443), `SERVER_ERROR` (line 456).
- `apps/docs/content/adapters/sentry.mdx:103`: the "Exception" bullet.

`src/sentry.ts:26-28`:

```ts
// V8 and Bun print `at fn (file:line:col)`, or `at file:line:col` without a name.
const STACK_FRAME =
  /^\s*at (?:(?:async )?(?<name>.+?) \()?(?<file>.+?):(?<line>\d+):(?<column>\d+)\)?$/u
```

`src/sentry.ts:104-131`:

```ts
/** Frames oldest first, as Sentry wants them. Lines that are not frames are skipped. */
const parseStack = (stack: string): SentryFrame[] => {
  const frames: SentryFrame[] = []
  for (const line of stack.split('\n')) {
    const match = STACK_FRAME.exec(line)
    if (!match) {
      continue
    }
    const {
      column,
      file: filename = '',
      line: lineno,
      name
    } = match.groups ?? {}
    frames.push({
      colno: Number(column),
      filename,
      ...(name && { function: name }),
      in_app: !(
        filename === 'native' ||
        filename.startsWith('node:') ||
        filename.includes('/node_modules/')
      ),
      lineno: Number(lineno)
    })
  }
  return frames.toReversed()
}
```

A V8 or Bun stack lists the innermost call first, so the first 50 frames read are the 50 innermost. `toReversed()` then puts them oldest first. The raw stack still goes out in full in the event's `extra` (`flattenMeta(entry.meta)`, line 252), as `error.stack`, so nothing is lost from the record.

The existing event test, `__tests__/adapters/sentry.test.ts:456-488` and `:491-584`: `SERVER_ERROR` holds a four-frame stack, and the test expects the four frames oldest first. Model the new tests on it:

```ts
const sentWithIssues = async (
  records: [LogLevel, string, Record<string, unknown>][],
  options: SentryTransportOptions
): Promise<FetchCall[]> => { ... }
...
    const [event] = eventEnvelopes(calls)
    ...
    expect(payload?.exception.values).toEqual([ { stacktrace: { frames: [ ... ] }, type: 'TypeError', value: 'boom' } ])
```

When no frame parses, `eventEnvelope` leaves `stacktrace` out (`...(frames.length > 0 && { stacktrace: { frames } })`, line 248).

Repo conventions that apply here:

- Lint is Ultracite (oxlint + oxfmt). Never disable a rule or edit lint config. Comments only for a non-obvious why; never an issue number, plan number or change story.
- `turbo` may append to the root `AGENTS.md`; never commit that.
- The reference library this project is compared with may be named only on `apps/docs/content/comparison.mdx` and `apps/docs/content/migration-from-*.mdx`. Do not name it anywhere in this change.

## Commands you will need

Run from the repository root unless a `cd` is shown. A fresh worktree has no `node_modules`: install first.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Sentry tests | `cd packages/logixlysia && bun test __tests__/adapters/sentry.test.ts` | all pass |
| Lint | `bun run lint` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Everything | `bun run check` | exit 0 (lint, changeset check, typecheck, build, tests) |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/sentry.ts` (two constants and `parseStack`)
- `packages/logixlysia/__tests__/adapters/sentry.test.ts` (`describe('logixlysia/sentry issues', ...)`)
- `apps/docs/content/adapters/sentry.mdx` (line 103)
- `.changeset/sentry-stack-limits.md` (create)

**Out of scope** (do NOT touch):

- `STACK_FRAME` itself: it stays as it is; only the input it sees is bounded.
- The structured logs envelope (`envelope`), the event's `extra`, and the raw `error.stack` it carries.
- `src/utils/error.ts`, which puts the stack on the record.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`, lint config.

## Git workflow

- Branch `improve/p20b-313-sentry-stack-limits` from `origin/main`.
- Conventional Commits, lower case after the colon, a body that says why. Example from this repo: `perf(output): redact a request's url and method once per request`.
- No attribution of any kind: no `Co-Authored-By`, no "Generated with" line, no mention of AI, agents, assistants, plans or plan numbers, in commits or in pull request text.
- Commit with `git -c commit.gpgsign=false commit ...`. Never edit git config.
- One commit is fine: `perf(sentry): skip long stack lines and keep the 50 innermost frames`.
- Do not push and do not open a pull request unless the reviewer who dispatched you says so.

## Steps

### Step 1: Write the failing tests

Add three tests to `describe('logixlysia/sentry issues', ...)` in `__tests__/adapters/sentry.test.ts`. Each logs one `ERROR` record with `{ error: { message, name: 'Error', stack }, status: 500 }` through `sentWithIssues(..., { issues: true })` and reads `eventEnvelopes(calls)[0]?.payload.exception.values[0]?.stacktrace?.frames`.

1. `'a stack line over 1024 characters gives no frame'` — the stack is `['Error: boom', \` at handler (/app/${'a'.repeat(1100)}.ts:1:2)\`, ' at /app/src/index.ts:2:1'].join('\n')`. The second line is a well-formed frame, longer than 1024 characters. Expect the frames to equal exactly one frame: `{ colno: 1, filename: '/app/src/index.ts', in_app: true, lineno: 2 }`.
2. `'keeps the 50 innermost frames, oldest first'` — the stack is `'Error: deep'` followed by 60 lines, `\` at f${index} (/app/src/f${index}.ts:${index + 1}:1)\``for`index`0 to 59 (index 0 is the innermost). Expect 50 frames; the last frame's`function`is`'f0'`and the first frame's`function`is`'f49'`.
3. `'a long line that is not a frame is skipped without scanning it'` — the stack is `['Error: bad input', \` at ${'x ('.repeat(87_382)}\`, ' at /app/src/index.ts:2:1'].join('\n')`(a 256 KB line). Expect the frames to equal the one`/app/src/index.ts`frame. Give this test a timeout of`1000` ms (`test(name, fn, 1000)`), and also take `performance.now()`before`sentWithIssues`and expect the elapsed time to be below 1000 ms, so the test fails the same way whether or not bun can fire its timeout while the expression blocks. On`main`the expression alone took 6.9 s on that line at`612274d5`; after the fix the test takes milliseconds. Tests 1 and 2 are the timing-free checks; this one guards the cost.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/sentry.test.ts -t "1024 characters|50 innermost|without scanning"` → all three fail: test 1 sees two frames, test 2 sees 60, test 3 times out. If test 1 or 2 passes, STOP.

### Step 2: Bound the parser

In `src/sentry.ts`, below `STACK_FRAME`:

```ts
// Sentry's own JavaScript SDK reads at most 1024 characters of a line and
// 50 frames. A longer line is never a frame, and the expression above takes
// time quadratic in the length of a line it does not match.
const MAX_STACK_LINE_LENGTH = 1024
const MAX_STACK_FRAMES = 50
```

In `parseStack`, at the top of the loop body: `if (line.length > MAX_STACK_LINE_LENGTH) { continue }`. After `frames.push(...)`: `if (frames.length === MAX_STACK_FRAMES) { break }`. Update the doc comment: `/** The innermost 50 frames, oldest first, as Sentry wants them. Lines that are not frames, or are too long to be, are skipped. */`.

Do not change the regular expression.

**Verify**: `cd packages/logixlysia && bun test __tests__/adapters/sentry.test.ts` → all pass, the three new tests and `'sends a server error as an event envelope beside its log'` included.

### Step 3: Prove the tests fail on `main`'s source

Commit first so `HEAD` holds your change.

```sh
git show origin/main:packages/logixlysia/src/sentry.ts > packages/logixlysia/src/sentry.ts
cd packages/logixlysia && bun test __tests__/adapters/sentry.test.ts -t "1024 characters|50 innermost|without scanning"; cd ../..
git checkout HEAD -- packages/logixlysia/src/sentry.ts
```

**Verify**: the middle command reports 3 fail; afterwards `git status --short packages/logixlysia/src` prints nothing.

### Step 4: Docs and changeset

`apps/docs/content/adapters/sentry.mdx:103`, the "Exception" bullet: after "and its stack trace parsed into frames.", add "Like Sentry's own SDK, it reads the 50 innermost frames and skips any line longer than 1024 characters."

Create `.changeset/sentry-stack-limits.md`:

```md
---
'logixlysia': patch
---

With `issues: true`, the Sentry adapter now skips stack lines longer than 1024 characters and keeps the 50 innermost frames, the limits Sentry's own SDK uses. A server error whose message held a long line, such as a request body, used to block the event loop while its event was built: about 0.4 s for a 64 KB line. The full stack is still sent as `error.stack`.
```

**Verify**: `bun run format && bun run lint` → exit 0.

### Last step: full checks

Run `bun run format`, then `bun run check` from the repository root. It must exit 0. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- Three tests in `describe('logixlysia/sentry issues', ...)`: the line-length cap and the frame cap are checked by their output, and a 256 KB line is checked under a 1000 ms test timeout. All three fail on `main` and pass after.
- `'sends a server error as an event envelope beside its log'` keeps its four frames.

## Done criteria

- [ ] `grep -n "MAX_STACK_LINE_LENGTH\|MAX_STACK_FRAMES" packages/logixlysia/src/sentry.ts` prints at least four lines
- [ ] `cd packages/logixlysia && bun test __tests__/adapters/sentry.test.ts` reports 0 fail
- [ ] Step 3 showed the three new tests failing on `main`'s `sentry.ts`
- [ ] `.changeset/sentry-stack-limits.md` exists with `'logixlysia': patch`
- [ ] `bun run check` exits 0
- [ ] `git diff --name-only origin/main...HEAD` lists only in-scope files
- [ ] `git log --format=%B origin/main..HEAD` contains no trailer and no mention of AI, agents or plans
- [ ] `NAME=$(basename apps/docs/content/migration-from-*.mdx .mdx | sed 's/^migration-from-//'); git diff origin/main...HEAD | grep -i "$NAME"` prints nothing

## STOP conditions

Stop and report back (do not improvise) if:

- The excerpts of `STACK_FRAME` or `parseStack` do not match the live code.
- Test 1 or 2 passes before Step 2.
- Test 3 takes more than 200 ms after Step 2 (check with `bun test ... -t "without scanning"`; bun prints each test's time). A short-line stack would then still be slow, and the fix is not the one described.
- An existing Sentry test changes its expected frames.
- A step's verification fails twice after a reasonable fix attempt.

## Maintenance notes

- If the stack format changes (a runtime that prints the outermost call first), the 50 kept frames would be the outermost. V8 and Bun print the innermost first today.
- Lines of 1024 characters or less that are not frames still run the expression. The worst case is then about 0.1 ms a line, bounded by the stack's line count.
- A reviewer should check that the expression did not change and that the cap counts parsed frames, not lines.
