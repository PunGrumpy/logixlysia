# Gauntlet

One process on virtual time. Timers, `Date`, `performance.now`, `hrtime`, `Math.random`, `fetch`, `node:fs` below `/gauntlet` and gzip are replaced, and the app is driven through `app.handle()`. Whatever the outside world decides the moment of (a vendor's answer, a disk operation, a chunk, a client that leaves) is an event. Each turn the seed picks one of all events, the first timer or the first immediate, so a seed is one interleaving and gives it again every time.

- `sim.ts` clock and scheduler, `disk.ts` files, `vendor.ts` ten real adapters' backends, `plan.ts` a seed's plan as plain data, `app.ts` app and model, `world.ts` one play, `check.ts` the oracle, `run.ts` workers and shrinking.
- Every line carries a token. The model says which lines must show; the memory transport is held against it, and vendors, console and files against both.
- Picks use random priorities with some fair noise, so that a seed can starve one event for long. An event waits at most 3 s, and no timer passes an immediate: without these limits the harness blamed the app for a disk that took ten minutes.

## Rejected

- Events in time order, as in `scripts/chaos`: an unlucky order never comes up unless its delays happen to be drawn.
- Real files and sockets: the kernel picks the order, so no seed replays it.
- Sleeping until quiet: three turns of the real loop with nothing left to run are exact here, as no work leaves the thread.

## Faults

Aborted, failing and never-ending streams, HEAD, one `Request` handled twice, thrown `Response`, `status()` and odd values, redirects from `onError`, a missing file, a body that does not parse, socket hooks that throw or reject; hostile getters, revoked Proxies, invalid and later changed Dates and objects; vendors that hang, reset, answer 5xx, 413, 3xx or 429 with `Retry-After`, or take a part; full disks, short writes, failing `open`, `close`, `stat`, `mkdir`, `rename` and `readdir`, a log cut by a crash; transports that throw, reject, stall or never end; hooks that fail; two apps on one file or vendor; sampling, filters, `autoRedact`, rotation with `maxFiles`, gzip and an interval; a clock set back; `flushLogixlysia()`, `waitUntil`, stop hooks, each with a deadline.

## Invariants

`lost-line`, `dup-line`, `accounting`, `mixed`, `leak`, `response`, `deadline`, `rotation`, `crash`, and `filter`, `flush`, `handle-leak`, `level`, `over-masked`, `priority`, `redirect`, `retry-hold`, `sampling`, `status`, `timing`.

## Not covered

A real server and WebSocket upgrade, a signal, process exit and `beforeExit`, two processes on one file, OTLP gzip, pino, `group()`, the same `Request` handled twice at once, and wording or colours. SIGTERM is only the stop hooks.

A flush handed to `waitUntil` that does nothing until its deadline passes here: one that took that long is not judged, as a vendor that hangs can hold it up too. `scripts/swarm` fails it.
