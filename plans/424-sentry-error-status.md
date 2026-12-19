# Plan 424: Keep logged client errors out of Sentry Issues

P1 / bug / S / low risk / independent. Planned at `2ea25225`, 2026-12-19.

`log.error(new HttpError(404, 'Missing'))` has `error.status` but no response status. In `packages/logixlysia/src/sentry.ts:151`, `const { status } = meta` misses it, so the adapter sends a false alert as well as the log.

1. Run `git diff --stat 2ea25225..HEAD -- packages/logixlysia/{src/sentry.ts,__tests__/adapters/sentry.test.ts} apps/docs/content/adapters/sentry.mdx` (expect empty), then `bun install --frozen-lockfile`.
2. In that suite use `sentWithIssues` or the Elysia route and `stubFetch`. Assert a nested 404 sends only the log; keep nested 5xx and no status eligible. Cover a conflicting numeric response status. Run `bun test packages/logixlysia/__tests__/adapters/sentry.test.ts` and see the extra event first.
3. In `opensIssue` prefer numeric `meta.status`, otherwise use numeric `meta.error.status`. Keep the level, error and 500 threshold checks. Clarify the option comment and the Issues section of that page. Do not change other adapters, the logger or public types.
4. Add a patch changeset under `.changeset/`. Run `bun test packages/logixlysia/__tests__/adapters/sentry*` and `bun run check` on Bun 1.3.14. Both must exit 0; verify scope with `git status --short`.

Branch `improve/p23-424-sentry`, one `fix(sentry): ...` commit. Stop on drift, scope changes, a lost log or two failed fix attempts. The reviewer maintains the index. Keep the two status sources distinct when changing error serialization.
