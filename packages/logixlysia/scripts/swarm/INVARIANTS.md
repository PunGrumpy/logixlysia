# Invariants

What the logger must keep true, the line that enforces it, and how far that is known.

- **PROVEN**: an argument from the code covers every case. The argument and what it assumes are given.
- **HOLDS FOR N**: N seeded runs found no counterexample. That is evidence, not a proof.
- **BROKEN**: a counterexample is known and still works.

`run.ts` replays a seed with `bun run swarm --seed <n>`, and `stop.ts` with `bun run swarm:stop --seed <n>`. A test named below failed before its fix and passes now. Line numbers are those of `488e6a9d`, and the counts were taken there on Bun 1.4.5 unless a row says otherwise. The runs behind the first table were `swarm` with 10,000 seeds, `swarm:hostile` with 1,000 and `swarm:stop` with 100, and none failed.

## The seven to start with

| Invariant | Enforced at | Label |
| --- | --- | --- |
| Each request that passes the filters and sampling gets one access line, on every sink that accepts its level | `src/index.ts:1656`, `src/index.ts:1680`, `src/logger/emit.ts:227`, `src/output/index.ts:126` | HOLDS FOR 10,000 seeds, with the exceptions below |
| Each entry handed to a batching transport is delivered, or counted in `onDropped` | `src/adapters/shared.ts:1215`, `src/adapters/shared.ts:961`, `src/adapters/shared.ts:986`, `src/adapters/shared.ts:1106` | HOLDS FOR 10,000 seeds |
| Context from one request never appears on another | `src/logger/emit.ts:180`, `src/index.ts:1213`, `src/context/request-context.ts:120` | HOLDS FOR 10,000 seeds. **BROKEN** for `useLogger()` around an inner app on the hook path |
| With `autoRedact`, no planted secret reaches a sink | `src/logger/emit.ts:184`, `src/utils/redact.ts:1933` | HOLDS FOR 10,000 seeds; that sinks get only the masked copy is PROVEN |
| No logger failure changes the app's response | `src/logger/emit.ts:255`, `src/utils/hook.ts:22`, `src/output/index.ts:124` | HOLDS FOR 10,000 seeds. **BROKEN** when a failure hook logs: the response is late, or never comes |
| `flushLogixlysia({ timeoutMs })` and shutdown end within their deadline | `src/output/shutdown.ts:75` | PROVEN |
| Rotation never loses a line, and a count in `maxFiles` never deletes the newest archive | `src/output/file-sink.ts:187`, `src/output/rotation-manager.ts:218` | No loss: HOLDS FOR 10,000 seeds. Newest archive: PROVEN |

### One access line

`finishRequest` returns when the record is `closed` and closes it before it writes, so it writes at most one line for each record. The error hook can add one more. On the hook path (`group()`, `guard()`, `aot: false`) the access line is written before the last hooks run, so an error thrown after it, in a route's `afterHandle` or by a response schema, gets a second line, an `ERROR` (`src/index.ts:2305`). `new Elysia().group('', g => g.use(plugin).get('/', () => 'ok', { afterHandle() { throw new Error('late') } }))` logs `INFO 200` and `ERROR 500`. A compiled app logs the `ERROR` alone.

That every request reaches `finishRequest` is not proven, because Elysia decides which hooks run. Known exceptions:

- A handler that never settles has no line.
- `group()` and `aot: false` can give no line or two in some hook orders. Deferred in `plans/README.md`.
- One `Request` object in two requests at once gives the right number of lines, with a status that can be the other's (plan 421).

Fixed before: a `HEAD` answered by a stream had no line (`head-stream-line.test.ts`), and a throwing WebSocket hook had two (`ws-hook-error-line.test.ts`).

### Delivered or dropped

`admits` counts an entry it refuses. `runSend` ends each batch once, by setting `batch.ended`, and ignores whatever arrives later. `release` counts what a deadline leaves behind. **This is at-least-once delivery, not exactly-once.** The vendor may hold a duplicate after an answer that does not say whether it stored the batch: a timeout, a connection that fails after the body was sent, a 408, or a 5xx (for OTLP a 408, 502, 503 or 504). A 429 and a refused connection are clear refusals. PostHog events (`uuid`) and Sentry Issues events (`event_id`) carry an id the vendor can use to drop a repeat, and a retry sends the same one. The other adapters send none.

BROKEN in two places:

- When a batch is split on a 413 and one half then fails, `send-failed` counts the whole batch, so it says more than was lost (plan 209, deferred). It never says less.
- An `onDropped` hook that logs with the logger that owns the queue feeds itself. `countDropped` runs the hook inside `push`, so while the queue is full each lost line logs another, which evicts one more. With the default queue and a vendor that answers 503 with a `Retry-After`, 700 requests led to about 93,000 hook calls and held one request for 120 ms. The queue ended up holding 640 lines that say lines were lost, and no request's line.

### Context

The store is keyed by the request's record, not by the `Request`, so two dispatches of one `Request` at the same time keep their own context.

BROKEN with `useAsyncLocalStorage` when a handler calls `inner.handle(...)` and the inner app is on the hook path. Without the wrap, the plugin enters the inner logger with `enterWith` (`src/index.ts:2267`), which changes the caller's scope too. What the outer handler merges through `useLogger()` before it awaits the inner call lands on the inner request's line, and what it merges later is lost. The docs describe the second half (`features/request-context.mdx`). The `log` of the handler itself is not affected.

### Secrets

`writeRecord` is the only function that writes to a plugin sink. The file, the console and every transport get `data`, `request` and the route from it, and all three are masked there. That part is proven. That the rules find every secret is not, and cannot be: they match names and shapes. Known to stay readable:

- a percent-encoded secret in a plain string
- anything in an object key or a `Map` key, such as an email or a `URL` with a password
- `BEARER` in capitals before a token with no known shape, and `Bearer` before a token of lowercase letters only
- an IPv6 address with a `:` right after it, such as `2001:db8::1:`
- an IPv4 address with a `.` right after it, at the end of a sentence
- the part before a raw `/`, `?` or `#` in a URL password
- a number under a sensitive name in the text of an error, such as `{"password":12345678}`

### Failure hooks

`config.onError` and `onDropped` are called for each failure, with no guard against a hook that causes the next one. A hook that logs with the plugin's own logger does that when the sink that failed gets its line too. One request is enough:

- With a log file that cannot be opened, `onError` ran more than 5,000 times in a second and did not stop.
- With a transport whose `log` throws, it recursed until the stack was full and printed about 3,600 console lines.
- With a transport whose `log` rejects without waiting for anything, the microtask queue never empties, and the process answers nothing more.

Without a hook the same failures print one line in five seconds.

### Deadline

1. `flushAll` first waits for `dueLines`, and stops at the signal. Only `src/index.ts:1674`, `src/index.ts:1871` and `src/index.ts:1970` add to it, and what they add ends after two turns of the event loop. It never waits for a handler.
2. Each transport call races the signal in `settlesBefore` (`src/utils/settles-before.ts`), and so do the file flush and close.
3. After the abort, `close` is started and not waited for.
4. The timer holds the process open, so the abort always comes.

A flush covers the lines logged before it. BROKEN outside our control on Bun 1.3: the server still answers on an open connection after `app.stop()` resolves, so a request answered after the last flush has no line once the process exits (first seen with `stop.ts` seed 2, once in about 400 runs; Bun 1.4.4 closes the connection).

This assumes that nothing blocks the thread: no transport, and no failure hook that feeds itself. Without `timeoutMs` there is no bound, as documented.

### Rotation

`flushChain` is replaced in the same turn it is read, so one write or rename runs at a time for each sink. `getFileSink` gives one sink to each real file: it follows links once, when a name is first used, so a link and its target share a sink. The archive queue does the same for each path. Count retention takes the file just rotated out of the candidates before it sorts them, and `maxFiles` is at least 1. A time in `maxFiles` can delete the newest archive when it is that old, as documented.

When the log file is itself a symlink, a rotation renames the file the link leads to. The link stays, the archives are beside the target, and each of 600 lines was there once, with and without `compress`.

BROKEN outside our control: if another process moves or deletes the live file, lines go to the old file until the next rotation (deferred). A link that is pointed elsewhere while the process runs is not followed again.

## Sinks and files

| Invariant | Enforced at | Label |
| --- | --- | --- |
| Each sink gets exactly the levels it accepts | `src/logger/emit.ts:227`, `src/output/index.ts:126` | PROVEN: the filter runs before any sink, and `minLevel` is compared for each transport |
| A sink that fails does not take the line from another | `src/output/index.ts:124`, `src/output/file.ts:70` | PROVEN: each transport call and the hand-over to the file have a `try` of their own, and the console comes last |
| A line in the file and on the console holds the values of the moment it was logged | `src/logger/emit.ts:197` | PROVEN: both texts are built before `emit` returns. A record that `sampling.tail` holds keeps class instances and errors by reference, as documented |
| A write that fails settles every line of its batch, written or not | `src/output/file-sink.ts:264` | PROVEN: every throw reaches one `catch`, which reports each line whose end is past the last byte taken. Pinned by `file-sink-full-disk.test.ts` |
| The line after a short write starts a new line | `src/output/file-sink.ts:247` | HOLDS FOR 1 real run under `ulimit -f` (at #979), and `file-sink-full-disk.test.ts` |
| A line never runs over its buffer, and the newline put before it never overwrites an unwritten byte | `src/output/file-sink.ts:166`, `src/output/file-sink.ts:250` | PROVEN: three bytes are kept for each UTF-16 unit, and UTF-8 needs no more. Byte 0 of a block is spare, and the byte before a later line belongs to a line that has left |
| Raw rotated files do not pile up behind a slow compression | `src/output/file-sink.ts:344` | PROVEN: a rotation first awaits the archive of the one before it |
| A raw rotated file is deleted only once its archive is whole | `src/output/rotation-manager.ts:124` | HOLDS FOR 60 kills, 15,546 acknowledged lines, 0 lost, 6 of them killed while compressing. `archive-short-write.test.ts` |
| No file handle leaks | `src/output/file-sink.ts:293`, `src/output/rotation-manager.ts:65` | HOLDS FOR 999 rotations, one open file after them. `file-sink-open-failure.test.ts` |
| A JSON line is one line to every reader | `src/output/json-line.ts:15` | PROVEN: JSON escapes C0 controls, and the three other line breaks are replaced. Checked on all 1,114,112 code points. `json-line-next-line.test.ts` |
| Request text cannot forge a text line or send an escape sequence | `src/utils/sanitize.ts:44` | PROVEN for the function on all 1,114,112 code points. That every caller uses it was read, not proven |
| A path glob takes time linear in the path | `src/sampling/glob.ts:68` | PROVEN: each token position is entered once for each character. `glob-cost.test.ts` |
| Masking a text takes about linear time | `src/utils/redact.ts:976`, `src/utils/redact.ts:1203` | HOLDS FOR 71 repeated shapes in four places, from 2 to 8 KB, and the four slowest up to 1 MB. `redact-error-text-time.test.ts` |
| Masking an object takes time linear in its size | `src/utils/redact.ts:1933` | **BROKEN** for a graph that shares objects, which is walked once for each path: 20 levels that each hold the next one twice took 0.7 s, and each level doubles it (deferred) |
| Masking never throws and never changes the caller's object | `src/utils/redact.ts:1635` | HOLDS FOR 20,000 random graphs with cycles, throwing getters and revoked proxies |

## Transports

| Invariant | Enforced at | Label |
| --- | --- | --- |
| The entries that wait are bounded | `src/adapters/shared.ts:1187` | PROVEN in number of entries. **BROKEN in bytes, and not promised**: 700 entries of 1 MB beside a hung vendor took 763 MB |
| A louder entry takes the place of the oldest at the quietest level | `src/adapters/shared.ts:1190` | PROVEN: `quietest` is lowered by each push and raised only when no entry of that level waits, so it is never above the real minimum. The buffer is in log order, so the first match is the oldest |
| An adapter ships the values of the moment an entry was logged | `src/adapters/shared.ts:1239` | PROVEN: `push` turns the entry into text before it returns. `withRedaction` is the exception: it holds `meta` until its model has run (deferred) |
| A slow vendor does not hold another | `src/adapters/shared.ts:776` | PROVEN: each queue has its own state. They share only the time budget at exit, and all send at once |
| Transports that share one copy of a record cannot change it for each other | `src/adapters/shared.ts:1484`, `src/utils/shared-text.ts:34` | PROVEN for the built-in adapters: what they share is text. Any other transport ends the sharing, and what it edits in `meta` is what it passes on. `shared-meta-copy.test.ts` |
| A redirect is not followed and not retried | `src/adapters/shared.ts:471`, `src/adapters/shared.ts:422` | PROVEN |
| Endpoint credentials stay out of hooks and the console | `src/adapters/shared.ts:230`, `src/adapters/shared.ts:430`, `src/adapters/shared.ts:477` | PROVEN for what the library writes, except with `LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS=1`, as documented. The reason a backend gives in a 2xx for entries it rejected is passed on as it is |
| No queue timer keeps the process alive | `src/adapters/shared.ts:932`, `src/adapters/shared.ts:895` | PROVEN: each is `unref`ed unless a caller waits. The send before exit holds the process on purpose |
| The send before exit ends | `src/adapters/shared.ts:716` | PROVEN: at most three rounds share 5 s. That starts over if the process keeps running, but no round outlives 10 s from the first time the event loop emptied. The clock is monotonic |
| A `Retry-After` hold ignores changes of the wall clock | `src/adapters/shared.ts:828`, `src/adapters/shared.ts:980` | PROVEN: it reads the monotonic clock. An HTTP date is turned into a length once, when it arrives. `retry-after-clock.test.ts` |

## Requests

| Invariant | Enforced at | Label |
| --- | --- | --- |
| One roll decides sampling for a whole request | `src/sampling/index.ts:167`, `src/index.ts:1376` | PROVEN: `begin` stores it, and `decide` reads it. A line that an `onRequest` hook writes before the plugin's own hook keeps its place and takes the request's roll: `early-line.test.ts`. Keys that never begin (WebSocket, a bare `createLogger`) roll for each line, as documented. So do several lines that `onRequest` hooks write before the plugin's own, with `aot: false` or inside `group()` or `guard()`: the request takes the roll of the last |
| Records that `sampling.tail` holds are freed with their request | `src/sampling/index.ts:158`, `src/sampling/index.ts:202` | PROVEN: only a request the plugin opened can hold any, at most `maxBufferedPerRequest`, and `finalize` deletes them. A handler that never settles keeps its own until the request is collected |
| A finished request can be collected | `src/index.ts:1690`, `src/index.ts:2135` | HOLDS: `request-retention.test.ts` |
| A value that throws when it is read does not throw into the handler that logs it | `src/logger/emit.ts:255`, `src/utils/error.ts:393` | HOLDS FOR 1,710 calls: 19 hostile values, 9 ways to log them, 5 configs, both paths |
| A hook that rejects never becomes an unhandled rejection | `src/utils/hook.ts:22`, `src/utils/hook.ts:12` | PROVEN for hooks called through `runHook` or `catchRejection`. `async-hooks.test.ts` |
| `mergeContext` cannot change the request id on a line | `src/context/request-context.ts:88` | PROVEN: the id is pinned, and a pinned field is skipped |
| The request id header survives a handler that replaces `set.headers` | `src/index.ts:698` | HOLDS: `replaced-set-headers.test.ts` |
| A transport that logs from its own flush is not flushed without end | `src/index.ts:1341` | PROVEN: a line written while a handed-off flush runs gets none, and one written later by what it started gets one more at most |
