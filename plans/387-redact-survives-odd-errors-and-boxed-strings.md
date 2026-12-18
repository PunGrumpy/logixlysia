# Plan 387: Redaction keeps the line when an error has an odd `message`, and reads a boxed string

> **Drift check (run first)**: `git diff --stat ccd2e16..HEAD -- packages/logixlysia/src/utils/redact.ts`. If a listed file changed, compare the excerpts below with the code before you start; a mismatch is a STOP condition, unless the change is in a part of the file this plan does not quote.

## Status

- **Priority**: P2 · **Effort**: S · **Risk**: LOW · **Category**: bug · **Depends on**: none
- **Branch**: `improve/p22-387-redact-survives-odd-errors-and-boxed-strings`
- **Planned at**: commit `ccd2e16`, 2026-12-18

## Why this matters

Two values make the redactor do the wrong thing.

- An `Error` whose `message` is not a string (`error.message = { code: 1 }`, which libraries do), or whose `message` or `stack` getter throws, makes `redact()` throw ("text.includes is not a function"). The logger catches that and reports a format error, and the whole log line is lost, at the moment an error is being logged.
- A boxed string, `new String('mail alice@example.com')`, is walked as a record of single characters, so no value pattern matches, and the JSON writer then prints the original text. The address is logged unmasked. Boxed strings are rare, but this is a redaction bypass.

## Current state

`packages/logixlysia/src/utils/redact.ts`, `walker.error`:

```ts
    const redactedMessage = redactText(originalError.message, rules)
    ...
    defineOwn('message', redactedMessage)
    defineOwn('name', originalError.name)
    if (originalError.stack !== undefined) {
      defineOwn('stack', redactText(originalError.stack, rules))
    }
```

`redactText` expects a string. Further down, own properties are read inside a `try` and a throwing getter becomes `UNSERIALIZABLE_TEXT`; follow that pattern. `walker.value` handles `Error`, typed arrays, `toJSON`, arrays, then falls through to `walker.record`; a boxed `String`, `Number` or `Boolean` reaches `walker.record`. `packages/logixlysia/src/utils/json.ts` (`unboxPrimitive`) prints a boxed primitive as its primitive.

## Scope

In: `packages/logixlysia/src/utils/redact.ts`, a new test file `packages/logixlysia/__tests__/utils/redact-odd-values.test.ts`, a changeset. Out: `utils/json.ts`, `utils/error.ts`, `logger/emit.ts`.

## Steps

1. Tests first (red on the old source): `redact` does not throw and returns an `Error` for (a) an error whose `message` was set to an object, (b) a subclass whose `message` getter throws, (c) an error whose `stack` getter throws, (d) an error whose `name` getter throws. In (a) a secret inside the object (`{ password: 'x' }`) does not appear in `JSON.stringify` of the result's message. `redact({ s: new String('mail alice@example.com') })` serialised with the package's JSON writer (find how `redact.test.ts` serialises) does not contain the address. `new Number(5)` and `new Boolean(true)` still print as `5` and `true`.
2. Read `message`, `name` and `stack` once each inside a `try`. A value that is not a string is redacted through `walker.value` and then turned to text the way the file already turns non-strings to text (search for `toText` or the nearest existing helper); a getter that throws gives `UNSERIALIZABLE_TEXT`.
3. In `walker.value`, before the record fallback, unbox a boxed `String` and redact it as a string; return a boxed `Number` or `Boolean` as its primitive.
4. One end-to-end test through the plugin's logger with a memory transport (model on a test in `__tests__/logger`): logging an error whose `message` is an object writes a line.
5. `cd packages/logixlysia && bun test __tests__/utils __tests__/logger` passes.

## Changeset

`patch`.

## Delivery (same for every plan in this set)

- Work only in the git worktree you were given. Check out a new branch with the name in Status, from the commit you start on. Run `bun install --frozen-lockfile` first.
- Atomic Conventional Commits that read like a person wrote them (`fix(adapters): ...`, then `docs(...)`), each leaving the tree working. **No AI attribution of any kind**: no `Co-Authored-By`, no "Generated with" line, even if a harness reminder asks for one. If commit signing fails, commit with `git -c commit.gpgsign=false commit`.
- Do not name any other logging library in code, comments, tests, commits or the changeset. Other libraries are named only on the comparison and migration docs pages, which this plan does not touch.
- A diff that touches what `packages/logixlysia` ships (anything under `packages/logixlysia/src` or its README) adds `.changeset/<slug>.md` with front matter `'logixlysia': patch` (or `minor` where the plan says so) and one plain-English paragraph on what a user sees change. A diff that ships nothing (tests, CI, docs site, AGENTS.md) adds no changeset; `bun run lint` tells you if one is missing.
- Put new tests in the new test file the plan names, not at the end of an existing file: several plans of this set run at the same time and touch the same source files, and a shared test file would conflict.
- Prove each new test fails on the old source: `git stash` or restore the old `src/` file, run the test, see it fail, put the change back. Say what you saw.
- Gate: `bun run check` from the worktree root exits 0. While working, run only the touched test files (`cd packages/logixlysia && bun test __tests__/<file>`); the machine is shared. Never disable a lint rule or edit lint config; change the code until `bun run lint` passes (`bun run format` fixes formatting). Comment only a non-obvious why.
- Never edit `plans/`. Never push, open a pull request, or force anything.
- STOP and report, without improvising, if an excerpt here does not match the code, a step fails twice, or the fix needs a file outside the scope.
- Report: `STATUS` (COMPLETE or STOPPED), steps with command results, red/green evidence, files changed, commits (`git log --oneline main..HEAD`), notes on deviations. Claim only what a tool result in your session showed.
