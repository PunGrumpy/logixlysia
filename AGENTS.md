# Logixlysia

`bun run check` must exit 0 before you finish. It runs lint, the changeset check, typecheck, build and tests.

CI runs the Bun version pinned in `packageManager` in the root `package.json`, and a machine may have a newer one, so check `bun --version`. Code around process exit, streams and WebSockets has passed on a newer Bun and hung on the pinned one, so such a change is not proven until CI passes.
