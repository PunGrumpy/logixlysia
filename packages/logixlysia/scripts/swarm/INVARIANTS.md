# Invariants

What the logger must keep true, the code that enforces it, and how far that is known.

- **PROVEN**: an argument from the code covers every case. The argument and what it assumes are given.
- **HOLDS FOR N**: N seeded runs found no counterexample. That is evidence, not a proof.
- **BROKEN**: a counterexample is known and still works.

`run.ts` replays a seed with `bun run swarm --seed <n>`, `stop.ts` with `bun run swarm:stop --seed <n>`, `hostile.ts` with `bun run swarm:hostile --seed <n>` and `scripts/gauntlet` with `bun run gauntlet --seed <n>`. A test named below failed before its fix and passes now.

"Enforced at" names functions and constants, not lines, so that `grep` still finds them after an edit. The counts were taken on 2026-12-28 on Bun 1.4.5 with Elysia 1.4.32, before the last fixes of the pull request that rewrote this file, unless a row says otherwise. The runs behind the first table were `swarm` with 10,000 seeds, `swarm:hostile` with 1,000, `swarm:stop` with 100 and `gauntlet` with 2,000, and none failed. A count that names no harness comes from a script that is not in the repo, and the row says what the script did.

A **layout** is one of the eight ways to mount the plugin in `__tests__/_helpers/layouts.ts`. On the **hook path**, which is `aot: false`, `group()`, `guard()` and modules that each mount their own plugin, Elysia skips the plugin's wrap for some or all requests, and the hooks write the line.

## The seven to start with

| Invariant | Enforced at | Label |
| --- | --- | --- |
| Each request that passes the filters and sampling gets one access line, on every sink that accepts its level | `src/index.ts` (`finishRequest`, `claimLine`), `src/logger/emit.ts` (`emit`, `isSuppressed`), `src/output/index.ts` (`logToTransports`) | HOLDS FOR 10,000 seeds of `swarm` and 2,000 of `gauntlet`. **BROKEN** in the cases listed below |
| Each entry handed to a batching transport is delivered, or counted in `onDropped` | `src/adapters/shared.ts` (`admits`, `runSend`, `release`, `countDropped`, `notifyDropped`) | HOLDS FOR 10,000 seeds of `swarm` and 2,000 of `gauntlet`, with the exceptions below |
| Context from one request never appears on another | `src/logger/emit.ts` (`recordKey`), `src/index.ts` (`recordIn`, `currentRecord`), `src/context/request-context.ts` (`createRequestContextStore`) | HOLDS FOR 10,000 seeds of `swarm` and 2,000 of `gauntlet`. **BROKEN** for `useLogger()` around an inner app on the hook path |
| With `autoRedact`, no planted secret reaches a sink | `src/logger/emit.ts` (`writeRecord`, `loggedRequest`, `loggedRoute`), `src/utils/redact.ts` (`redact`, `redactRequest`, `redactString`) | HOLDS FOR 10,000 seeds of `swarm`, 2,000 of `gauntlet` and 1,000 of `swarm:hostile`; that sinks get only the masked copy is PROVEN |
| No logger failure changes the app's response | `src/logger/emit.ts` (`emit`), `src/utils/hook.ts` (`runHook`), `src/utils/report.ts` (`createErrorReporter`, `hooksBehindLine`), `src/output/index.ts` (`logToTransports`) | HOLDS FOR 10,000 seeds of `swarm` and 2,000 of `gauntlet`, and for failure hooks that log (`dropped-hook-logs-later.test.ts`, `hooks-of-two-sinks.test.ts`) |
| `flushLogixlysia({ timeoutMs })` and shutdown end within their deadline | `src/output/shutdown.ts` (`shutdownWithin`, `startDeadline`, `flushAll`) | PROVEN |
| Rotation never loses a line, and a count in `maxFiles` never deletes the newest archive | `src/output/file-sink.ts` (`flushAfter`, `maybeRotate`, `getFileSink`), `src/output/rotation-manager.ts` (`queueArchive`, `cleanupRotated`) | No loss: HOLDS FOR 10,000 seeds of `swarm` and 2,000 of `gauntlet`. Newest archive: PROVEN |

### One access line

`finishRequest` returns when the record is `closed` and closes it before it writes, so it writes at most one line for each record. When several plugins see one request, `claimLine` gives the line to one of them.

The `onError` hook in `src/index.ts` can add one more. In `group()`, in `guard()` and in modules that each mount their own plugin, the access line is written before the last hooks run, so an error thrown after it, in a route's `afterHandle` or by a response schema, gets a second line with its own level. `new Elysia().group('', g => g.use(plugin).get('/', () => 'ok', { afterHandle() { throw new Error('late') } }))` logs `INFO 200` and `ERROR 500`. A compiled app logs the `ERROR` alone.

That every request reaches `finishRequest` is not proven, because Elysia decides which hooks run. BROKEN, each seen on Elysia 1.4:

- A handler that never settles has no line.
- With `aot: false`, and in `group()` and `guard()`, a route that the plugin's hooks do not reach has no line. `usage.mdx` says so.
- `group()` and `aot: false` can give no line or two in some hook orders. Deferred in `plans/README.md`.
- A handler that throws `null` or `undefined` answers 500. `group()` and `guard()` write no line, `aot: false` writes `INFO 200`, and modules that each mount the plugin write `ERROR 500` with an empty message. The other layouts write `ERROR 500` with the message of a `TypeError`.
- A handler that returns an `Error` can still be `INFO 200` on the hook path, while the client gets a 500 or the status of the error's `toResponse()`. It happens when a later hook or `toResponse()` waits for a timer or for I/O. A later `afterHandle` that returns an `Error` in place of another answer does it too, without a wait. In `group()` and `guard()` a frozen or sealed error with a `toResponse()` is one as well: `followToResponse` reads the answer by putting its own `toResponse` on the error, and calling the app's a second time would run its side effects twice. `log-levels.mdx` says so.
- `set.status = 0` answers 500, and every line of it is `ERROR 500` (`unsendable-response.test.ts`). `group()`, `guard()` and modules that each mount the plugin write that line twice.
- In `group()` and `guard()`, a socket hook that fails is logged as `ERROR GET /chat 500` and not as `ERROR WS /chat` when the app has a `code` of its own in its context. An `open` hook that throws at once then makes the line of the upgrade an `ERROR 200`. `websocket.mdx` says so.
- Behind a setup plugin, a socket hook that fails has no line, and a returned `Error` has its status alone. The docs say so.

One `Request` object in two requests at once gives two lines, each with its own status: 1,200 pairs, 150 in each layout, with random statuses, waits and errors.

Fixed before: a `HEAD` answered by a stream had no line (`head-stream-line.test.ts`), a throwing WebSocket hook had two inside `wrapWs` (`ws-hook-error-line.test.ts`) and none outside it (`failure-lines.test.ts`), a returned `Error` was `INFO 200` on the hook path (`returned-error.test.ts`), `Response.error()` was `INFO 0` (`unsendable-response.test.ts`), and a malformed `Host` header put the whole URL in the path (`malformed-host.test.ts`).

### Delivered or dropped

`admits` counts an entry it refuses. `runSend` ends each batch once, by setting `batch.ended`, and ignores whatever arrives later. `release` counts what a deadline leaves behind. **This is at-least-once delivery, not exactly-once.** The vendor may hold a duplicate after an answer that does not say whether it stored the batch: a timeout, a connection that fails after the body was sent, a 408, or a 5xx (for OTLP a 408, 502, 503 or 504). A 429 and a refused connection are clear refusals. PostHog events (`uuid`) and Sentry Issues events (`event_id`) carry an id the vendor can use to drop a repeat, and a retry sends the same one. The other adapters send none.

Three kinds of entry are left out of `onDropped`:

- A line that `onDropped` itself logs, when the queue is full or closed, or when its request fails or is rejected. Counting it would call the hook again, without end (`dropped-hook-logs-later.test.ts`). A close at its deadline and the report at exit count it.
- A line that another failure hook logs because of such a line alone. See "Failure hooks" below.
- A line logged so late in `exit` that the adapters' last report is over, as in an `exit` listener that was added after the first entry.

BROKEN in one place: when a batch is split on a 413 and one half then fails, `send-failed` counts the whole batch, so it says more than was lost (plan 209, deferred). It never says less.

A queue can also lose far more than an outage explains. When 500 entries take longer than `timeout` to send, `runSend` fails them all after the retries, sends one small batch that works, and `startSend` then takes 500 again. On virtual time, with 60 lines of 11 KB a second over a link of 1 MB a second, 10 seconds without the vendor cost 31,470 of 36,000 lines. Each was counted. With `maxEntriesPerRequest: 100` none was lost, and none without the outage.

A full queue is read from its start for each louder entry that takes a place (`findQuieter`). This costs time, not lines: about 20 µs of CPU for each such line with 640 entries waiting, and 105 µs with 10,240.

### Context

The store is keyed by the request's record, not by the `Request`, so two dispatches of one `Request` at the same time keep their own context.

BROKEN with `useAsyncLocalStorage` when a handler calls `inner.handle(...)` and the inner app has `aot: false`, or has the plugin inside `group()` or `guard()` with an `async` handler. Without the wrap, the `onRequest` hook in `src/index.ts` enters the inner logger with `enterWith`, which changes the caller's scope too. What the outer handler merges through `useLogger()` before it awaits the inner call lands on the inner request's line, and what it merges later is lost. The docs describe the second half (`features/request-context.mdx`). The `log` of the handler itself is not affected.

### Secrets

`writeRecord` is the only function that writes to a plugin sink. The file, the console and every transport get `data`, `request` and the route from it, and all three are masked there. That part is proven. That the rules find every secret is not, and cannot be: they match names and shapes. Known to stay readable:

- a percent-encoded secret in a plain string
- anything in an object key or a `Map` key, such as an email or a `URL` with a password
- `BEARER` in capitals before a token with no known shape, and `Bearer` before a token of lowercase letters only
- an IPv6 address with a `:` right after it, such as `2001:db8::1:`
- an IPv4 address with a `.` right after it, at the end of a sentence
- the part before a raw `/`, `?` or `#` in a URL password, and the rest too when the host has no dot
- in a plain string, a pair with no `?`, `&`, `;` or `#` right before its name, such as `password=abc` or `&amp; token=x`, unless it starts a form body such as `token=x&a=1`, and JSON such as `{"password":"abc"}`. In the text of an error both are masked
- the plural names `sessionCookies` and `accessTokens`
- even in the text of an error, a JSON list or object under a sensitive name, `{ password: 'abc' }`, and `Key (token)=(abc) already exists.` from Postgres
- `password=abc` in a field of an error such as `fix` or `hint`. In its `message`, `stack`, `why`, `internal` and `detail` it is masked

### Failure hooks

A hook that logs with the plugin's own logger can cause the next failure, when the sink that failed gets its line too. The hooks behind a line are kept with it: the hook that logged it, and each hook whose own line that hook was called for. A line that tail sampling holds has them in its record (`BufferedRecord`). A hook is not called for a line it is behind, and four rules follow from that:

- `config.onError`: `createErrorReporter` runs the hook in an async scope of its own, and `hooksBehindLine` reads that scope when a line is logged. A sink that fails for a line of the hook goes to stderr and not to the hook. This also covers what the hook logs after an `await` or from a timer (`on-error-that-logs.test.ts`). It covers too much when the hook starts a loop of the app, such as a job queue that starts with its first job: the loop keeps the scope of the hook for good, and a lost line of any later job goes to stderr and not to the hook.
- `onDropped` of an adapter, and both hooks of `withRedaction`: `runFailureHook` runs them in the same kind of scope, and a line from that scope is lost without another call. The scope follows a line through the model of `withRedaction` to the adapter inside. An adapter asks for the scope of each line once a failure hook has run in the process, and keeps the hooks behind each entry, so that a failed or rejected batch counts the other entries only (`dropped-hook-logs.test.ts`, `dropped-hook-logs-later.test.ts`). The adapter's `onError` runs outside that scope, so what it logs is counted.
- A batch, a block of file lines and an interval timer hold lines of several callers, so none of them keeps the scope of the line that started it. `hooksBehindLines` gives a failed batch no hooks when a line of the app is in it, and else the hooks behind any of its lines (`hooks-of-two-sinks.test.ts`). The adapter's `onError` gets the count of the entries that a full queue dropped when some batch ends, and is called for those entries and not for that batch.
- `config.onError` and the `onError` of `withRedaction` hear of a failed batch through the one `log()` that waited for it, and that can be a line of the hook. The call of a transport for such a line gets a scope of its own (`callWithLosses`), in which each adapter tells whose lines were lost (`tellLosses`): those of every failed request that the `log()` caused, though it rejects with the first error only (`hooks-of-two-sinks.test.ts`). The hook is called when one of them is not its own (`reportLosses`). A transport can fail before the adapter inside it does, as one that races a timeout, so what that call loses later is judged too. A `flush()` or `close()` that fails is judged in the same way (`on-error-that-flushes.test.ts`). When no adapter tells anything, as with a transport of your own, the line of the call counts, and for a `flush()` the hook that called `flushLogixlysia`, if one did. The thrown error is not asked: a transport around the adapter can wrap it, or throw it again for another line (`transport-around-an-adapter.test.ts`).

The hooks of two sinks cannot feed each other either. A line that a hook logs has more hooks behind it than the line the hook was called for, unless a line of the app was lost too, and each sink loses that one once. So the calls after one line of the app end. They can be many: 162 for three adapters and a `config.onError` that each log from a timer, with batches of one. The price is a line that `onDropped` does not count: hook A logs a line, another sink loses that line and nothing else, and what the hook of that sink logs about it is lost by the sink of hook A. Counted, that line would have hook A log again, and so on: with batches of three, two adapters and a `config.onError` that log, the process then answered nothing more. `config.onError` is left out in the same way, and stderr gets the failure. The hook called for an entry that a line of a hook pushed out of a full queue, and the hook called for a rotation that fails after a line of a hook, count as called for that line.

BROKEN for what the guards do not see. The first case had five requests and then one second:

- The `onError` option of an adapter, when it logs to that adapter. Each failed send calls it again: about 50 times with `flushIntervalMs: 20` and 800 with `0`. The answers were not late. `configuration.mdx` says that this option is not covered.
- A `config.onError` that hands the failure to a loop that was running before, which then logs it. The scope does not follow it there, and the hook ran 82,000 more times.
- A transport of your own that hands its lines to an adapter from a loop or a timer of its own. The adapter then tells nobody what a send lost. When a line of `config.onError` filled the failed batch, stderr gets the failure, and the hook does not hear of the lines of the app in it.
- A transport of your own that keeps its lines and rejects its `flush()`. Nothing tells whose lines it lost, so each flush of the app calls `config.onError` again for the line that the hook logged at the flush before: five calls for five flushes. `configuration.mdx` says so.
- A `config.onError` that logs and then calls `flushLogixlysia` with a `timeoutMs` while a transport hangs. The deadline calls the hook with `sink: 'shutdown'`, outside the guards, and the hook flushes again: 20 calls at a cap of 20. The same on `main`.
- Two adapters, where the `onDropped` of one logs a line that the other sends in a request of its own, next to a request that loses only a line of `config.onError`. `config.onError` is called once for that line of its own. It ends there.

Without a hook, each failing transport, enricher hook and plugin's log file prints one line in five seconds (`report-each-source.test.ts`).

### Deadline

1. `flushAll` first waits for `dueLines`, and stops at the signal. Only `finishRequest`, `finishWhenSettled` and `closeUnwrappedLater` in `src/index.ts` add to it, through `holdFlushes`, and what they add ends with `afterResponseHooks`, after two turns of the event loop. It never waits for a handler.
2. Each transport call races the signal in `settlesBefore` (`src/utils/settles-before.ts`), and so do the file flush and close.
3. After the abort, `close` is started and not waited for.
4. The timer in `startDeadline` holds the process open, so the abort always comes.

A flush covers the lines logged before it. BROKEN outside our control on Bun 1.3: the server still answers on an open connection after `app.stop()` resolves, so a request answered after the last flush has no line once the process exits (first seen with `stop.ts` seed 2, once in about 400 runs). Bun 1.3.14 answered one more request there. Bun 1.4.5 and 1.5.0 closed the connection.

This assumes that nothing blocks the thread: no transport, and no failure hook that feeds itself. Without `timeoutMs` there is no bound, as documented.

### Rotation

`flushChain` is replaced in the same turn it is read, so one write or rename runs at a time for each sink. `getFileSink` gives one sink to each real file: it follows links once, when a name is first used, so a link and its target share a sink. The archive queue does the same for each path. Count retention takes the file just rotated out of the candidates before it sorts them, and `maxFiles` is at least 1. A time in `maxFiles` can delete the newest archive when it is that old, as documented.

When the log file is itself a symlink, a rotation renames the file the link leads to. The link stays, the archives are beside the target, and each of 600 lines was there once, with and without `compress`.

BROKEN outside our control: if another process moves or deletes the live file, lines go to the old file until the next rotation (deferred). A link that is pointed elsewhere while the process runs is not followed again.

BROKEN when the open file itself goes bad, as when its disk is unmounted and mounted again. `ensureOpen` opens a file only when the sink has none, and `maxSize` and `interval` both need the size, which is read from the bad handle. On a mount that was killed and mounted again, each of 25 later lines was lost, with `maxSize`, with `interval` and without rotation. `onError` heard of each (`ENOTCONN`). `flushLogixlysia` with `close: true` lets go of the handle, and the next line was written.

## Sinks and files

| Invariant | Enforced at | Label |
| --- | --- | --- |
| Each sink gets exactly the levels it accepts | `src/logger/emit.ts` (`isSuppressed`), `src/output/index.ts` (`logToTransports`) | PROVEN: the filter runs before any sink, and `minLevel` is compared for each transport |
| A sink that fails does not take the line from another | `src/output/index.ts` (`logToTransports`), `src/output/file.ts` (`addToFile`), `src/utils/json.ts` (`stringifyForLog`) | PROVEN: each transport call and the hand-over to the file have a `try` of their own, the JSON text that the file and the console share is made by a function that catches what it reads, and the console comes last |
| A line in the file and on the console holds the values of the moment it was logged | `src/logger/emit.ts` (`writeRecord`), `src/output/file.ts` (`formatLine`) | PROVEN: both texts are built before `emit` returns. A record that `sampling.tail` holds keeps class instances and errors by reference, as documented |
| A write that fails settles every line of its batch, written or not | `src/output/file-sink.ts` (`flushPart`) | PROVEN: every throw reaches one `catch`, which reports each line whose end is past the last byte taken. Pinned by `file-sink-full-disk.test.ts`. A line that lacks only its newline is reported too, and is whole in the file |
| The line after a short write starts a new line | `src/output/file-sink.ts` (`flushPart`, `endsInsideLine`) | HOLDS FOR 200 real short writes, one at each file size limit from 100 to 299 bytes, and `file-sink-full-disk.test.ts` |
| A line never runs over its buffer, and the newline put before it never overwrites an unwritten byte | `src/output/file-sink.ts` (`add`, `blockFor`, `flushPart`) | PROVEN: three bytes are kept for each UTF-16 unit, and UTF-8 needs no more. Byte 0 of a block is spare, and the byte before a later line belongs to a line that has left |
| Raw rotated files do not pile up behind a slow compression | `src/output/file-sink.ts` (`maybeRotate`) | PROVEN: a rotation first awaits the archive of the one before it |
| A raw rotated file is deleted only once its archive is whole | `src/output/rotation-manager.ts` (`compressFile`, `gzipFile`) | HOLDS FOR 60 kills with `SIGKILL`, 11,562 acknowledged lines, 0 lost, 9 of them killed while compressing. `archive-short-write.test.ts` |
| No file handle leaks | `src/output/file-sink.ts` (`ensureOpen`, `endsInsideLine`), `src/output/rotation-manager.ts` (`gzipFile`) | HOLDS FOR 2,000 seeds of `gauntlet`, and for 999 rotations in one process, with one open file after them. `file-sink-open-failure.test.ts` |
| A JSON line is one line to every reader | `src/output/json-line.ts` (`formatJsonLine`, `escapeLineBreaks`) | PROVEN: JSON escapes C0 controls, and the three other line breaks are replaced. Checked on all 1,114,112 code points. `json-line-next-line.test.ts` |
| Request text cannot forge a text line or send an escape sequence | `src/utils/sanitize.ts` (`sanitizeLogText`) | PROVEN for the function on all 1,114,112 code points. That every caller uses it was read, not proven |
| With `useColors: false`, no line has a color code | `src/logger/create-logger.ts` (`resolveColors`) | **BROKEN** outside our control: on Bun, `console.error` prints in red on a terminal by itself. Seen on Bun 1.3.14, 1.4.5 and 1.5.0. Bun 1.3 also does it for a file while stdout is a terminal. `NO_COLOR` turns both off. `configuration.mdx` says so |
| A path glob takes time linear in the path | `src/sampling/glob.ts` (`compilePattern`, `compileGlob`) | PROVEN: each token position is entered at most once for each character, and a glob is at most two patterns, as written and as a URL encodes it. `glob-cost.test.ts` |
| Masking a text takes about linear time | `src/utils/redact.ts` (`queryValueSpans`, `pairValueSpans`, `redactErrorText`) | HOLDS FOR 71 repeated shapes in four places, from 2 to 8 KB, and four of the slowest up to 1 MB. `redact-error-text-time.test.ts` |
| A line costs no more than writing each object in it once, and 16,384 characters | `src/utils/line-budget.ts` (`LineBudget`) | HOLDS FOR 200 seeded graphs in text and JSON, with and without `autoRedact`. `object-graph-cost.test.ts`. The tree under a text line can hold an object twice more, in a row and in a list: `TreeBudget` counts a list, and what is inside it, only after those characters, since counting them before costs every line. **BROKEN** without `autoRedact` for an object that getters return and whose `toJSON` returns a new object each time: `stringifyWithReplacer` sees only the new object and can write it for each getter, as `JSON.stringify` does. Finding the shared one takes one more call of each getter. `withRedaction` is not covered: it calls the model for each path down to `maxDepth` |
| Masking never throws and never changes the caller's object | `src/utils/redact.ts` (`redact`, `Walk`) | HOLDS FOR 20,000 random graphs with cycles, throwing getters and revoked proxies |

## Transports

| Invariant | Enforced at | Label |
| --- | --- | --- |
| The entries that wait are bounded | `src/adapters/shared.ts` (`admits`, `isFull`, `maxWaiting`) | PROVEN in number of entries. **BROKEN in bytes, and not promised**: 700 entries of 1 MB beside a hung vendor took 720 MB |
| A louder entry takes the place of the oldest at the quietest level | `src/adapters/shared.ts` (`findQuieter`, `push`, `quietest`) | PROVEN: `quietest` is lowered by each push and raised only when no entry of that level waits, so it is never above the real minimum. The buffer is in log order, so the first match is the oldest. `swarm` plays each drop again from the console lines and fails when the vendor got the entry that had to go |
| An adapter ships the values of the moment an entry was logged | `src/adapters/shared.ts` (`push`, `textOf`, `HeldEntry`) | PROVEN: `push` turns the entry into text before it returns. `withRedaction` is the exception: it holds `meta` until its model has run (deferred) |
| A slow vendor does not hold another | `src/adapters/shared.ts` (`createBatchQueue`) | PROVEN: each queue has its own state. They share only the time budget at exit, and all send at once |
| Transports that share one copy of a record cannot change it for each other | `src/adapters/shared.ts` (`createTransport`), `src/utils/shared-text.ts` (`onlyReads`, `shareText`, `writeOnce`) | PROVEN for the built-in adapters: what they share is text. Any other transport ends the sharing, and what it edits in `meta` is what it passes on. `shared-meta-copy.test.ts` |
| A retry sends the whole batch again | `src/adapters/shared.ts` (`postWithRetry`, `postOnce`) | HOLDS FOR one 503 and seven kinds of body: a string, bytes, an `ArrayBuffer`, a `DataView`, a `Blob`, a `FormData` and a `URLSearchParams`. **BROKEN** for a `ReadableStream`, which JavaScript can return from `body` though the types ask for a string: Bun sends it once, so the retry fails, and Node 26 does not send it at all. `onDropped` counts the lines |
| A redirect is not followed and not retried | `src/adapters/shared.ts` (`postOnce`, `readFailure`) | PROVEN |
| Endpoint credentials stay out of hooks and the console | `src/adapters/shared.ts` (`withoutCredentials`, `readFailure`, `postOnce`) | PROVEN for what the library writes, except with `LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS=1`, as documented. The reason a backend gives in a 2xx for entries it rejected is passed on as it is |
| No queue timer keeps the process alive | `src/adapters/shared.ts` (`startInterval`, `holdOpenWhileAwaited`, `resetIfStillRunning`) | PROVEN: each is `unref`ed unless a caller waits. The send before exit holds the process on purpose |
| The send before exit ends | `src/adapters/shared.ts` (`sendHeldEntries`, `MAX_EXIT_SENDS`, `EXIT_SEND_TIMEOUT_MS`, `EXIT_SEND_WINDOW_MS`) | PROVEN: at most three rounds share 5 s. That starts over if the process keeps running, but no round outlives 10 s from the first time the event loop emptied. The clock is monotonic |
| A `Retry-After` hold ignores changes of the wall clock | `src/adapters/shared.ts` (`onHold`, `runSend`, `retryAfterOf`) | PROVEN: it reads the monotonic clock. An HTTP date is turned into a length once, when it arrives. `retry-after-clock.test.ts` |

## Requests

| Invariant | Enforced at | Label |
| --- | --- | --- |
| One roll decides sampling for a whole request | `src/sampling/index.ts` (`begin`, `decide`), `src/index.ts` (`rollRequest`) | PROVEN for one plugin: `begin` stores the roll, and `decide` reads it. A line that an `onRequest` hook writes before the plugin's own hook keeps its place and takes the request's roll (`early-line.test.ts`). **BROKEN** for several such lines with `aot: false` or inside `group()` or `guard()`: each is rolled alone, and the request takes the roll of the last, as documented. **BROKEN** for one such line when modules each mount their own plugin, because two plugins roll: with `INFO` at 50, 198 of 400 requests kept one of the two lines without the other. Keys that never begin (WebSocket, a bare `createLogger`) roll for each line, as documented |
| Records that `sampling.tail` holds are freed with their request | `src/sampling/index.ts` (`begin`, `buffer`, `finalize`) | PROVEN: a request holds at most `maxBufferedPerRequest`, and `finalize` deletes them. A handler that never settles, and a `Request` that is logged for but never handled, keep their own until the request is collected, because the maps are weak |
| A finished request can be collected | `src/index.ts` (`finishRequest`, `settleReturnedError`, `exitRequestScope`) | HOLDS FOR 100 requests of each of four kinds of answer, and 100 in each layout. `request-retention.test.ts` passes when fewer than half of them are left |
| A stopped app can be collected | `src/websocket/wrap-ws.ts` (`createWsHandlerWrapper`) | HOLDS FOR 60 apps, one after the other, each with one WebSocket, once Elysia's own listener is taken off (`closed-app.test.ts`). **BROKEN** outside our control: `listen()` of Elysia 1.4 adds a `beforeExit` listener that it never removes, so all 60 stay in memory, with and without the plugin. On Bun 1.3 they stay without that listener too |
| A value that throws when it is read does not throw into the handler that logs it | `src/logger/emit.ts` (`emit`), `src/utils/error.ts` (`normalizeLoggedError`) | HOLDS FOR 1,710 calls: 19 hostile values, 9 ways to log them, 5 configs, both paths. A revoked proxy given as the whole context loses its line, and `onError` hears of it |
| A hook that rejects never becomes an unhandled rejection | `src/utils/hook.ts` (`runHook`, `catchRejection`) | PROVEN for hooks called through `runHook` or `catchRejection`. `async-hooks.test.ts` |
| `mergeContext` cannot change the request id on a line | `src/context/request-context.ts` (`pinContext`, `mergeFields`) | PROVEN: the id is pinned, and a pinned field is skipped |
| The request id header survives a handler that replaces `set.headers` | `src/index.ts` (`keepRequestIdHeader`) | HOLDS FOR 320 requests: four kinds of headers object, five kinds of answer, with and without an id from the client, in each layout. `replaced-set-headers.test.ts` |
| The app answers as it does without the plugin | `src/index.ts` (`createWrap`, `keepAnswered`) | HOLDS FOR 10,000 seeds of `swarm`, which compares each answer with that of a twin app. **BROKEN** outside our control on Elysia 1.4 with `aot: false`: once a plugin has an `onAfterHandle` hook, ours or one that does nothing, a `response` schema neither checks nor strips what a handler returns, so `{ id, hash }` goes out whole where the schema has only `id`. `mapResponse` hooks run in another order on Elysia 1.x too, as `usage.mdx` says |
| A transport that logs from its own flush is not flushed without end | `src/index.ts` (`handOffLateFlush`, `LAST_LATE_FLUSH_GENERATION`) | PROVEN: a line written while a handed-off flush runs gets none, and one written later by what it started gets one more at most |
