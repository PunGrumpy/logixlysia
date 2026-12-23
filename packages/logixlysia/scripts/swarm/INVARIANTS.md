# Invariants

What the logger must keep true, the line that enforces it, and how far that is known.

- **PROVEN**: an argument from the code covers every case. The argument and what it assumes are given.
- **HOLDS FOR N**: N seeded runs found no counterexample. That is evidence, not a proof.
- **BROKEN**: a counterexample is known and still works.

`run.ts` replays a seed with `bun run swarm --seed <n>`, and `stop.ts` with `bun run swarm:stop --seed <n>`. A test named below failed before its fix and passes now. Line numbers are from the commit that last changed this file.

## The seven to start with

| Invariant | Enforced at | Label |
| --- | --- | --- |
| Each request that passes the filters and sampling gets one access line, on every sink that accepts its level | `src/index.ts:1024`, `src/logger/emit.ts:293`, `src/output/index.ts:158` | HOLDS FOR 10,000 seeds |
| Each entry handed to a batching transport is delivered, or counted in `onDropped` | `src/adapters/shared.ts:1003`, `src/adapters/shared.ts:1269`, `src/adapters/shared.ts:1435` | HOLDS FOR 10,000 seeds |
| Context from one request never appears on another | `src/logger/emit.ts:208`, `src/index.ts:1441` | HOLDS FOR 10,000 seeds |
| With `autoRedact`, no planted secret reaches a sink | `src/logger/emit.ts:212`, `src/utils/redact.ts:2598` | HOLDS FOR 10,000 seeds; that sinks get only the masked copy is PROVEN |
| No logger failure changes the app's response | `src/logger/emit.ts:322`, `src/utils/hook.ts:32`, `src/output/index.ts:174` | HOLDS FOR 10,000 seeds |
| `flushLogixlysia({ timeoutMs })` and shutdown end within their deadline | `src/output/shutdown.ts:75` | PROVEN |
| Rotation never loses a line, and a count in `maxFiles` never deletes the newest archive | `src/output/file-sink.ts:139`, `src/output/rotation-manager.ts:246` | No loss: HOLDS FOR 10,000 seeds. Newest archive: PROVEN |

### One access line

`finishRequest` returns when the record is `closed` and closes it before it writes, so a second line for one record cannot happen. That every request reaches it is not proven, because Elysia decides which hooks run. Known exceptions:

- A handler that never settles has no line.
- `group()` and `aot: false` can give no line or two in some hook orders. Deferred in `plans/README.md`.
- One `Request` object in two requests at once gives the right number of lines, with a status that can be the other's (plan 421).

Fixed here: a `HEAD` answered by a stream had no line (`head-stream-line.test.ts`), and a throwing WebSocket hook had two (`ws-hook-error-line.test.ts`). With `aot: false` a hook that throws a primitive, such as a string, still has two.

### Delivered or dropped

`admits` counts an entry it refuses. `endBatch` acts once for each batch, whatever arrives later. `abandon` counts what is left. **This is at-least-once delivery, not exactly-once.** The vendor may hold a duplicate after an answer that does not say whether it stored the batch: a timeout, a connection that fails after the body was sent, a 408, or a 5xx (for OTLP a 408, 502, 503 or 504). A 429 and a refused connection are clear refusals. Only PostHog events carry an id the vendor can use to drop a repeat.

BROKEN in one place: when a batch is split on a 413 and one half then fails, `send-failed` counts the whole batch, so it says more than was lost (plan 209, deferred). It never says less.

### Secrets

`writeRecord` is the only function that writes to a plugin sink. The file, the console and every transport get `logData`, `logRequest` and the route from it, and all three are masked there. That part is proven. That the rules find every secret is not, and cannot be: they match names and shapes. Known to stay readable:

- a percent-encoded secret in a plain string
- a password in a `URL` used as a `Map` key
- `BEARER` in capitals before a token with no known shape
- an IPv6 address with a `:` right after it, such as `2001:db8::1:`
- an IPv4 address with a `.` right after it, at the end of a sentence

### Deadline

1. `flushAll` first waits for `dueLines`, and stops at the signal. Only `src/index.ts:1183` and `src/index.ts:1222` add to it, and what they add ends after two turns of the event loop. It never waits for a handler.
2. Each transport call races the signal in `untilSettledOrAborted` (`src/output/index.ts:183`), and so do the file flush and close.
3. After the abort, `close` is started and not waited for.
4. The timer holds the process open, so the abort always comes.

A flush covers the lines logged before it. BROKEN outside our control on Bun 1.3: the server still answers on an open connection after `app.stop()` resolves, so a request answered after the last flush has no line once the process exits (first seen with `stop.ts` seed 2, once in about 400 runs; Bun 1.4.4 closes the connection).

This assumes that no transport blocks the thread. Without `timeoutMs` there is no bound, as documented.

### Rotation

`flushChain` is replaced in the same turn it is read, so one write or rename runs at a time for each sink, and `getFileSink` gives one sink to each real directory and file name. The archive queue does the same for each path. Count retention takes the file just rotated out of the candidates before it sorts them, and `maxFiles` is at least 1. A time in `maxFiles` can delete the newest archive when it is that old, as documented.

BROKEN outside our control: if another process moves or deletes the live file, lines go to the old file until the next rotation (deferred). When the log file is itself a symlink, the first rotation renames the link and the next lines go to a new file beside it. No line is lost (600 lines checked with and without `compress`). With `compress` the file the link pointed to stays next to its archive, so its lines exist twice.

## Sinks and files

| Invariant | Enforced at | Label |
| --- | --- | --- |
| Each sink gets exactly the levels it accepts | `src/logger/emit.ts:293`, `src/output/index.ts:158` | PROVEN: the filter runs before any sink, and `minLevel` is compared for each transport |
| A write that fails settles every line of its batch, written or not | `src/output/file-sink.ts:218` | PROVEN: every throw from `handle.write` reaches `settleCutShort`. Pinned by `file-sink-full-disk.test.ts` |
| The line after a short write starts a new line | `src/output/file-sink.ts:208` | HOLDS FOR 1 real run under `ulimit -f`, and `file-sink-full-disk.test.ts` |
| A raw rotated file is deleted only once its archive is whole | `src/output/rotation-manager.ts:149` | HOLDS FOR 40 kills, 3,209 acknowledged lines, 0 lost. `archive-short-write.test.ts` |
| No file handle leaks | `src/output/file-sink.ts:240`, `src/output/rotation-manager.ts:24` | HOLDS FOR 40 seeds and 1,485 rotations. `file-sink-open-failure.test.ts` |
| A JSON line is one line to every reader | `src/output/json-line.ts:21` | PROVEN: JSON escapes C0 controls, and the three other line breaks are replaced. `json-line-next-line.test.ts` |
| Request text cannot forge a text line or send an escape sequence | `src/utils/sanitize.ts:65` | PROVEN for the function on all 1,114,112 code points. That every caller uses it was read, not proven |
| A path glob takes time linear in the path | `src/sampling/glob.ts:66` | PROVEN: each token position is entered once for each character. `glob-cost.test.ts` |
| Masking takes about linear time | `src/utils/redact.ts:1362` | HOLDS FOR 60 repeated shapes from 2 to 8 KB. `redact-error-text-time.test.ts` |
| Masking never throws and never changes the caller's object | `src/utils/redact.ts:2588` | HOLDS FOR 7,878 graphs and 18,095 runs |

## Transports

| Invariant | Enforced at | Label |
| --- | --- | --- |
| The entries that wait are bounded | `src/adapters/shared.ts:1445` | PROVEN in number of entries. **BROKEN in bytes, and not promised**: 700 entries of 1 MB beside a hung vendor took 958 MB |
| A louder entry takes the place of the oldest at the quietest level | `src/adapters/shared.ts:1464` | HOLDS FOR 10,000 seeds |
| A slow vendor does not hold another | `src/adapters/shared.ts:886` | PROVEN: each queue has its own state. They share only the time budget at exit, and all send at once |
| Transports that share one copy of a record cannot change it for each other | `src/adapters/shared.ts:1731`, `src/utils/shared-snapshot.ts:28` | PROVEN for the built-in adapters, which only read an entry. A `body` of your own gets its own copy, and any other transport ends the sharing, so what it edits is what it passes on. `shared-meta-copy.test.ts` |
| A redirect is not followed and not retried | `src/adapters/shared.ts:557` | PROVEN |
| Endpoint credentials stay out of hooks and the console | `src/adapters/shared.ts:560` | PROVEN, except with `LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS=1`, as documented |
| No queue timer keeps the process alive | `src/adapters/shared.ts:1234` | PROVEN: each is `unref`ed unless a caller waits |
| A `Retry-After` hold ignores changes of the wall clock | `src/adapters/shared.ts:924` | PROVEN: it reads the monotonic clock. `retry-after-clock.test.ts` |

## Requests

| Invariant | Enforced at | Label |
| --- | --- | --- |
| One roll decides sampling for a whole request | `src/sampling/index.ts:196` | PROVEN: `begin` stores it, and `decide` reads it. Keys that never begin (WebSocket, a bare `createLogger`) roll for each line, as documented |
| A finished request can be collected | `src/index.ts:1032` | HOLDS: `request-retention.test.ts` |
| A hook that rejects never becomes an unhandled rejection | `src/utils/hook.ts:22` | PROVEN for hooks called through `runHook` or `catchRejection`. `async-hooks.test.ts` |
| The request id header survives a handler that replaces `set.headers` | `src/index.ts:918` | HOLDS: `replaced-set-headers.test.ts` |
