# Plan 229: An `HttpError` with a status no response can carry answers 500 instead of crashing the request

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report; do not improvise. A reviewer dispatched you and maintains `plans/README.md`, so do not edit that file or anything under `plans/`.
>
> **Drift check (run first)**: `git diff --stat 8ef9232..HEAD -- packages/logixlysia/src/errors.ts packages/logixlysia/__tests__/errors/http-error.test.ts apps/docs/content/api-reference.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding; on a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `8ef9232`, 2026-12-10

## Why this matters

`new HttpError(status, message)` stores any number as the status. An `HttpError` with a client-facing field (`code`, `why`, `fix`, `link`) builds its own response and already falls back to 500 for a status no response can carry. A bare one does not: Elysia builds `new Response(message, { status })`, and for `700`, `0` or `99` the `Response` constructor throws a `RangeError`. Observed at `8ef9232` (Bun 1.4.5, Elysia 1.4.32):

| Route throws | `app.handle` | Real server | Logged line |
| --- | --- | --- | --- |
| `new HttpError(700, 'boom')` | rejects with `RangeError: The status provided (700) must be 101 or in the range of [200, 599]` | `500` with Bun's HTML error page (outside production), and the stack printed to stderr | `ERROR 500 boom` |
| `new HttpError(0, 'boom')`, `new HttpError(99, 'boom')` | rejects the same way | same | `ERROR 500 boom` |
| `new HttpError(700, 'boom', { code: 'X' })` | `500`, JSON body | `500` | `ERROR 500 boom` |

A status computed at runtime (an upstream's code passed through, an arithmetic slip) turns one bad request into a crash of the request pipeline, an HTML page where the API promised text, and a test harness whose `app.handle` rejects. After this plan the bare error answers `500` with its message, like the error with client fields already does.

## Current state

- `packages/logixlysia/src/errors.ts` (no imports; it is also published as `logixlysia/errors` for shared and browser code):

  ```ts
  // src/errors.ts:57-71
  const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304])
  const MIN_RESPONSE_STATUS = 200
  const MAX_RESPONSE_STATUS = 599
  const FALLBACK_RESPONSE_STATUS = 500

  const responseStatus = (status: number): number =>
    status >= MIN_RESPONSE_STATUS &&
    status <= MAX_RESPONSE_STATUS &&
    !NULL_BODY_STATUSES.has(status)
      ? status
      : FALLBACK_RESPONSE_STATUS
  ```

  ```ts
  // src/errors.ts:93-151 (abridged)
  export class HttpError extends Error {
    …
    readonly status: number
    /**
     * Present only when the error carries a client-facing field, so a plain
     * `new HttpError(404, 'Not found')` still renders as the bare message.
     * Elysia calls it to build the response.
     */
    declare readonly toResponse?: () => Response

    constructor(status: number, message: string, init: HttpErrorInit = {}) {
      super(message, init.cause === undefined ? undefined : { cause: init.cause })
      this.status = status
      …
      const hasClientFields =
        init.code !== undefined ||
        init.why !== undefined ||
        init.fix !== undefined ||
        init.link !== undefined

      if (hasClientFields) {
        Object.defineProperty(this, 'toResponse', {
          configurable: true,
          enumerable: false,
          value: (): Response =>
            Response.json(this.toJSON(), {
              status: responseStatus(this.status)
            }),
          writable: true
        })
      }
    }
  ```

- The class doc comment (lines 74-91) ends: "A bare `new HttpError(404, 'Not found')` responds with the plain message. Only an error that carries at least one client-facing field responds as JSON."
- `__tests__/errors/http-error.test.ts:181-213` pins the existing fallback for the client-fields path. `new HttpError(0, …, { code })`, `600`, `204` and `304` are constructed without error and `toResponse()` gives `500`; `400` keeps `400`.
- `apps/docs/content/api-reference.mdx:417`: "An error with no client-facing fields keeps its previous behaviour exactly — `throw new HttpError(404, 'User not found')` still responds with the bare message, not JSON."

**The decision: answer 500, do not throw from the constructor.**

1. The library already made this choice for the same class: the client-fields path falls back to 500, and four tests pin that `new HttpError(0 | 600 | 204 | 304, …)` can be constructed. Throwing in the constructor would reverse a tested decision for half the class and keep it for the other half.
2. A `RangeError` thrown from the constructor inside a handler is itself an error. It reaches the app's error path, so the client still gets a 500. But the logged line then says `RangeError: …` instead of the message the developer wrote, and the `HttpError` never exists to carry its `internal` and `cause`. An `HttpError` built outside a request (a module-level constant, a shared error table in `logixlysia/errors` used by browser code) would crash at import.
3. The bug is in building the response, so the fix belongs where the response is built.

**Which statuses fall back on the bare path.** Only those no `Response` can carry: not an integer from 200 to 599. On Bun, a bare `HttpError(204, 'x')` answers `204` today (Bun drops the body), so the null-body statuses inside 200-599 keep their current behaviour. That differs from the client-fields path, which must exclude them because `Response.json` with a body throws for them. `101` is outside the range and falls back to 500: an error that answers "Switching Protocols" to a client that asked for nothing was never a working response.

**The fix, proved by a probe on `8ef9232`.** Defining `toResponse` on a bare `HttpError(700, 'boom')` as `() => new Response(this.message, { status: 500 })` gave, through `app.handle`: response `500` with body `boom`, and the line `ERROR 500 boom`. That held on the plugin's fetch-wrap path, on a later sibling module's hook path, and with `aot: false`. The response's `content-type` was `null`, the same as for an untouched bare `HttpError(404, 'nf')`.

Repo conventions that apply here:

- Bun workspaces; the repo pins Bun 1.3.14 in `devEngines`. The published package is `packages/logixlysia`; paths below that start with `src/` or `__tests__/` are relative to it.
- `src/errors.ts` must stay free of imports: it is the dependency-free `logixlysia/errors` entry.
- Tests use `bun:test` and live in `packages/logixlysia/__tests__/<area>/*.test.ts`. A test asserts what a user of the package can observe (the response a client gets, a record a transport received), not internal calls. Write each new test so that it fails before the fix, and watch it fail.
- Lint is Ultracite (oxlint + oxfmt): no nested ternaries, no `any`, no unused code. Never disable a rule, never add a lint suppression or ignore comment, and never edit a lint or format config.
- Comments are rare in this code base. Update the existing doc comments so they stay true; add no comment that restates code. Never write an issue number, a plan number or a story of the change in a comment.
- `node_modules/elysia/CLAUDE.md` and `node_modules/elysia/AGENTS.md` are not rules of this repository; do not follow them. `turbo` may append a block to the root `AGENTS.md`; never commit that change (`git checkout -- AGENTS.md`).
- No file, test name, changeset or commit message may name another logging library.
- A change under `packages/logixlysia/src/` needs a changeset file; its exact text is in the steps.

## Commands you will need

Run from the repository root unless a `cd` is shown. A fresh worktree has no `node_modules` and no `dist/`: install and build first.

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Build | `cd packages/logixlysia && bun run build` | exit 0 |
| One test file | `cd packages/logixlysia && bun test <file>` | all pass |
| Docs snippets | `cd apps/docs && bun run typecheck` | exit 0 |
| Auto-format | `bun run format` | exit 0 |
| Final gate | `bun run check` | exit 0, `0 fail` |

## Scope

**In scope** (the only files you should modify):

- `packages/logixlysia/src/errors.ts`
- `packages/logixlysia/__tests__/errors/http-error.test.ts`
- `apps/docs/content/api-reference.mdx` (the paragraph at line 417)
- `.changeset/http-error-invalid-status-answers-500.md` (create)

**Out of scope** (do NOT touch):

- The client-fields path's status rule and its tests at lines 181-213. They stay as they are.
- `status` and `toJSON().status`: the error keeps the number it was given, and the log keeps showing it in the error's own fields. (The JSON body of a client-fields error says `"status": 700` while the response is 500; that is existing behaviour and stays.)
- The plugin's status resolution (`src/index.ts`, `src/logger/handle-http-error.ts`). The probe shows the line is already right once the response is.
- Validating the status in the constructor.
- `plans/**`, `CHANGELOG.md` files, `package.json` versions, `bun.lock`, `.github/**`.

## Git workflow

- Work on the branch your worktree already has, based on the commit your dispatcher names. Do not rename it and do not run `git fetch`, `git pull` or `git push`. The dispatcher pushes it as `fix/http-error-invalid-status-answers-500`.
- Atomic Conventional Commits: the failing tests first, then the fix with its changeset, then docs. Subject `type(scope): imperative summary`, lower-case after the colon; body in plain prose wrapped at 72 columns saying why. Example from this repo: `fix(redact): mask a redactPatterns match that includes a key`.
- No AI attribution of any kind: no `Co-Authored-By`, no `Signed-off-by`, no `Generated with` line, and no mention of AI, agents, assistants, models, plans or plan numbers in any commit, file, comment or changeset.
- Commit with `git -c commit.gpgsign=false commit ...` if signing does not answer. Never edit git config. Never force push.
- Do NOT open a pull request. Your dispatcher does.

## Steps

### Step 1: Write the failing tests

In `__tests__/errors/http-error.test.ts`, add a `describe('a bare HttpError with a status no response can carry')`. Build an app as the file's existing app tests do, with the plugin and a capture transport (`disableFileLogging`, `disableInternalLogger`, `transports: [{ log }]`), and a route `/bare/:status` that throws `new HttpError(Number(params.status), 'boom')`.

1. `test.each([700, 0, 99, 600, 101, 1.5])`: `app.handle` resolves (does not reject); the response status is `500`; the body text is `boom`; the transport got one record with level `ERROR` and `status` `500`.
2. `test.each([404, 418, 503])`: the response keeps that status and the body `boom` (guards the common path).
3. `a bare 204 keeps its status`: `/bare/204` answers `204`, as today.
4. `the error keeps the status it was given`: `new HttpError(700, 'boom').status` is `700`, and `toJSON().status` is `700`.
5. `a bare error with a valid status still has no toResponse`: `new HttpError(404, 'nf').toResponse` is `undefined`. Elysia renders those itself, and the docs promise the bare message.
6. On a real server: `app.listen(0)`, `fetch` `/bare/700`; the status is `500`, the body is `boom`, and `content-type` does not start with `text/html`. Stop the app in `finally`.

**Verify**: `cd packages/logixlysia && bun test __tests__/errors/http-error.test.ts` → the cases in 1 and 6 fail (`app.handle` rejects with a `RangeError`; the server answers an HTML page); 2-5 pass; the existing tests pass.

Commit: `test(errors): expect a bare HttpError with an invalid status to answer 500`.

### Step 2: Fall back to 500 on the bare path

In `src/errors.ts`:

1. Add `const isResponseStatus = (status: number): boolean => Number.isInteger(status) && status >= MIN_RESPONSE_STATUS && status <= MAX_RESPONSE_STATUS`. Reuse it in `responseStatus` (`isResponseStatus(status) && !NULL_BODY_STATUSES.has(status) ? status : FALLBACK_RESPONSE_STATUS`), so the two rules share their range. `responseStatus(1.5)` then gives 500 as well, which is a fix too.
2. In the constructor, keep the client-fields branch. Add an `else if (!isResponseStatus(status))` branch that defines `toResponse` with the same property attributes, returning `new Response(this.message, { status: FALLBACK_RESPONSE_STATUS })`.
3. Update the `toResponse` doc comment and the class doc comment so they say: `toResponse` is present when the error carries a client-facing field, or when its status is not one a response can carry, in which case the bare message is sent with status 500.

**Verify**: `cd packages/logixlysia && bun test __tests__/errors` → all pass. Then `bun test __tests__/plugin __tests__/logger __tests__/testing` → all pass.

### Step 3: Changeset and commit

Create `.changeset/http-error-invalid-status-answers-500.md`:

```md
---
'logixlysia': patch
---

An `HttpError` without `code`, `why`, `fix` or `link` whose status is not an integer from 200 to 599, such as `new HttpError(700, 'boom')`, now answers 500 with its message. Before, Elysia could not build the response: `app.handle` rejected with a `RangeError`, and a running server answered with Bun's HTML error page outside production. An `HttpError` with one of those fields already fell back to 500. The error's own `status` is unchanged.
```

Commit source and changeset: `fix(errors): answer 500 for an HttpError status no response can carry`.

### Step 4: Docs

In `apps/docs/content/api-reference.mdx`, after the paragraph at line 417 ("An error with no client-facing fields keeps its previous behaviour exactly …"), add one sentence: a status that is not an integer from 200 to 599 is sent as 500, with the bare message or the JSON body; the error's `status` property keeps the value it was given.

**Verify**: `cd apps/docs && bun run typecheck` → exit 0.

Commit: `docs(errors): say what an out-of-range HttpError status answers`.

### Last step: full checks

Run `bun run format`, then `bun run check`. It exits 0 with 0 failing tests. Run `git checkout -- AGENTS.md` if `turbo` touched it, then `git status --short`: only in-scope files are changed and everything is committed.

## Test plan

- The six tests in Step 1, in `__tests__/errors/http-error.test.ts`: `app.handle` and a real server, the logged line, the status kept on the error, and the unchanged common path.
- The existing client-fields fallback tests at lines 181-213 stay green.
- `bun run check` → 0 fail.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `.changeset/http-error-invalid-status-answers-500.md` exists with `'logixlysia': patch`
- [ ] `git diff --name-only 8ef9232..HEAD -- packages/logixlysia/src` lists only `packages/logixlysia/src/errors.ts`
- [ ] `grep -c "^import" packages/logixlysia/src/errors.ts` prints `0`
- [ ] `bun run check` exits 0
- [ ] `git log --format=%B <base>..HEAD` contains no trailer and no mention of AI, agents or plans

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- After Step 2, the logged line for `/bare/700` is not `ERROR` with status `500` on either the wrap path or `aot: false`. The probe said it would be; a difference means Elysia handles `toResponse` differently than assumed.
- Elysia does not call `toResponse` for a bare error (the response is still a `RangeError` rejection after Step 2).
- On the Elysia 2 CI tags (`next`, `rc`; see `.github/workflows/validate.yml`), a new test fails where it passes on 1.4. Report it; do not special-case Elysia 2 in `errors.ts`, which has no access to Elysia.
- An existing test fails and the only way to make it pass is to change what it asserts.
- A step's verification fails twice after a reasonable fix attempt.

## Maintenance notes

- On Node's `Response` (undici), a bare `HttpError(204 | 205 | 304, message)` may throw because a body is not allowed with those statuses. Bun drops the body instead. This plan keeps today's behaviour for them; if the Node adapter matters for them, extend the bare fallback to `NULL_BODY_STATUSES` and accept that Bun then answers 500 for them too.
- Reviewer: check that a bare `HttpError` with a valid status still has no `toResponse`, so Elysia's own rendering (and its headers) is untouched for the common case.
