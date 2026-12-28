# Changelog

## 6.21.1

### Patch Changes

- c5dfd62: With `autoRedact`, a secret in the query of a URL that was joined or escaped badly is masked. For `/cb??token=abc`, `/cb?page=1&amp;token=abc` and a name with a space around it, such as `&%20token=abc`, the token was logged in clear in the request URL when `logQueryParams` is on, and in a `query` object that your own code logs.
- c5dfd62: A full batch that a vendor refused is reported to `config.onError` when the `onDropped` hook of its adapter logs at once. The line of the hook ended the wait for that batch before its failure was kept, so the promise of `log()` resolved as if the entries had been stored. `flush()` could do the same.
- c5dfd62: An interval rotation that fails, as in a directory the app may not write to, is now tried again one `interval` later and calls `onError` once for each try. It was tried and reported again with every write to the file, so a busy app called `onError` for nearly every request until the permission was fixed.
- c5dfd62: `bun app.ts 2> errors.log` in a terminal now writes plain lines to the file, with the level as a word, the full date and long values up to 2,048 characters. Only stdout was checked, so the file got color codes, a time without a date and values cut at 200 characters, and a search for `ERROR` found nothing. On Bun 1.3 an `ERROR` line in that file still starts and ends with color codes, because its `console.error` prints in red whenever stdout is a terminal. `NO_COLOR=1` turns that off, and the colors in the terminal too. With only stdout redirected, warnings and errors now keep their colors in the terminal.
- c5dfd62: `logRotation` with `maxFiles` or `compress` but neither `maxSize` nor `interval` now prints a warning at startup. Such a config never rotates the log file, so it grew until the disk was full and nothing said why.
- c5dfd62: The startup message now prints a URL that opens for a server on an IPv6 address: `http://[::1]:3000` where it printed `http://::1:3000`.
- c5dfd62: A terminal without colors, as with `TERM=dumb`, `FORCE_COLOR=0` or `--no-color`, now shows the level of a line as a word. The line had only the fox, whose background color says the level, so an `INFO` line could not be told from a `DEBUG` or `WARNING` one.
- c5dfd62: One model call that reports `NaN` or another value that is no number of tokens no longer turns the token totals of its request into `null`. The count is left out and the tokens counted before it stay. This also holds for the numbers you pass to `mergeAIMetrics`, where a sum with a missing field gives `NaN`.
- c5dfd62: An `async` `sampling.tail.keep` is now reported through `onError` with `sink: 'sampling'`, as an `async` enricher is. The logger cannot wait for it, so it keeps nothing. Failed requests were left out of the log and nothing said why. A `keep` that rejects used to report its own reason, and now reports the same `TypeError` as any other `async` one.
- c5dfd62: An app that logged a WebSocket line through `wrapWs` no longer stays in memory after its server has stopped and its logger is closed. This matters to a process that builds many apps, such as a test suite. On Elysia 1.x an app started with `app.listen()` still stays, because of a `beforeExit` listener of Elysia's own. Bun 1.3 keeps every server that was started, and its app with it.
- c5dfd62: An `onDropped` hook that logs after an `await` or from a timer is no longer called for the lines it logged itself. With a full queue it called itself without end, and one that logged after an `await` could keep the server from answering at all. The same loop is gone for a hook that logs when a request fails or the vendor rejects its entries, for the `onDropped` and `onError` of `withRedaction`, and for an adapter wrapped in `withRedaction`. The hooks of two adapters, or of an adapter and `config.onError`, no longer call each other without end: a hook is not called for a line that another hook logged about one of its own lines. The `onError` of an adapter is still called again after each failed send when it logs to that adapter.
- c5dfd62: An `onDropped` hook that logs is called once for each line that was lost. The line it logged was lost too while the queue was full, which called the hook again: 700 requests to a vendor that was down ran it about 95,000 times, and the queue then held only the hook's own lines and none of the requests. The same loop is gone for the hooks of `withRedaction`, where a model that failed to load and an `onDropped` that logs stopped the app at its first request.
- c5dfd62: A transport of your own that calls an adapter's `log()` and does not return its promise no longer ends a Node server when the vendor is down. The example in the PostHog docs was such a transport, and now returns the promise. Return it in yours too: `config.onError` then hears of a full batch that could not be sent, and without it only the adapter's `onDropped` does.
- c5dfd62: With head sampling on, a line that an `onRequest` hook writes with `store.logger` before `.use(logixlysia())` is now kept or dropped with the rest of its request. It had a roll of its own, so with `INFO: 50` about half of the requests showed that line alone or everything but that line. `sampling.tail` now brings it back too when the request fails. With `aot: false`, or with the plugin inside `group()` or `guard()`, head sampling keeps only one such line with its request. Several are still rolled one by one, and the request takes the roll of the last.
- c5dfd62: `error.at` now shows the whole path of an error made at the top level of a module in a folder with a parenthesis in its name, such as `(auth)`. `src/(auth)/login.ts:1:20` was printed as `auth)/login.ts:1:20`.
- c5dfd62: A path glob in `logFilter` and `sampling.tail.paths` now matches a route with a space or a character outside ASCII when it is written as the route is, such as `/café` or `/สินค้า/**`. The path of a request is percent-encoded, so an excluded route was logged and `tail.paths` kept nothing. A glob that starts with neither `/` nor a wildcard, such as `health`, can match no path, and a `console.warn` at startup now says so.
- c5dfd62: A `createHttpTransport` whose `body` returns anything other than a string, bytes, a `Blob`, a `URLSearchParams`, a `FormData` or a `ReadableStream` now fails the batch and says so, for example `body must return a string, got array`. An `async` body, one without a `return`, and one that forgets `JSON.stringify()` went out as an empty body or as text such as `[object Object]`. With a vendor that answers 200 to that, every line was lost without a word.
- c5dfd62: Interval rotation goes on after the clock of the machine is set back. The live file was not rotated until the clock passed its creation time again, so a clock set back two days gave two days of lines in one file. Now at most one rotation is late.
- c5dfd62: `otelEnricher()` and `injectTraceContext()` add nothing when the active span has no valid ids, as when tracing is suppressed for a request or no tracer provider is registered. They wrote a `trace_id` and a `span_id` of all zeros, also over the real `trace_id` that `traceparentEnricher()` read from the caller.
- c5dfd62: A client that sends a `Host` header no URL can have, such as `x:99999` or `a%zz`, is now logged like any other. The console and the log file showed the whole URL as its path, the query string included even though `logQueryParams` was off. `logFilter` and the sampling globs were matched against that text, so the request had a line under `exclude: ['/health']` and none under `include: ['/api/**']`.
- c5dfd62: An enricher, a `requestId.generator` and a `sampling.tail.keep` can now be methods of a class that read `this`, as the methods of a transport could. Before this such an enricher failed on every request, and a generator that counted gave each request the same id.
- c5dfd62: `mergeAIMetrics(log, undefined)` records nothing, as `log.mergeContext(undefined)` does. It threw, so a handler that passed on the usage of an SDK answer without one gave its client a `500`.
- c5dfd62: `autoRedact` now masks a field named `bearer`, which `@elysiajs/bearer` puts in the context, a name that ends in `cookie`, such as `sessionCookie`, and lists such as `passwords`, `clientSecrets` and `apiKeys`. An opaque token under one of these names was logged in clear. `tokens` keeps its value, because it is most often a count. A count under one of the new names, such as `apiKeys: 3`, is masked too.
- c5dfd62: A loop that merges into the same nested object, such as `log.mergeContext({ items: { [id]: result } })` for each item of a batch, no longer blocks the server. Each merge copied the whole object, so 4,000 of them took more than two seconds. They now take about as long as merges at the top level.
- c5dfd62: A `null` for `logRotation.maxSize`, `logRotation.interval` or `logRotation.maxFiles` still throws at startup, and the error now names the option and what it accepts. It read `null is not an object (evaluating 'value.trim')`. A level in `sampling.head` that is `undefined` counts as left out, as its type allows. It threw.
- c5dfd62: With `autoRedact`, a number under a secret name in JSON that an error quotes is masked like a string: `billing said 422 to {"cvv":735}` kept the card code. A pair such as `password=abc` is now also masked in the `why`, `internal` and `detail` of an error. It was masked in `message` and `stack` only. The detail that Postgres writes for a duplicate key, `Key (token)=(abc123) already exists.`, is another shape and is still logged as it is.
- c5dfd62: A log call with objects that refer to each other, such as users with their roles and roles with their users, no longer blocks the server or writes a line of many megabytes. Ten such objects took about 3 seconds of CPU in text mode and wrote a 137 MB line in JSON.
  
  An object that appears more than once is still written each time while the line is short. Once the line is longer than 16,384 characters, an object that is already in it is written as `[Repeated]`. An id, a date or a URL is written each time, as text. A JSON line still has each object in full once, down to 64 levels, and an object inside itself is still `[Circular]`. That now holds for one whose `toJSON` returns a new object each time, which was written 64 levels deep before. A value in which no object appears twice is written as before, at any length.
  
  In the tree under a text line, an object can come after those characters once more in a row of its own and once more in a list. Without `autoRedact`, an object that getters return, and whose `toJSON` returns a new object each time, can still be written once for each getter.
  
  A text line ends a value after 2,048 characters, so there `[Repeated]` can also stand for an object in the part that an earlier row cut off.
- c5dfd62: An `onError` hook in the plugin's `config` that logs with the plugin's own logger no longer calls itself without end. When the sink that had failed also failed for the line of the hook, the hook was called again and logged again. A wrong log path or a full disk turned one line into thousands a second, and a transport whose `log()` rejects at once kept the server from answering at all. A failure of a line that the hook logs now goes to stderr, at most once every five seconds, also when an adapter loses that line in a flush or a close. That holds for every line from work that the hook started. The `onError` option of a batching transport is not covered: forwarded to a hook that logs to the same transport, it still calls the hook after each send that fails.
- c5dfd62: `{ip}` in `customLogFormat` now ends at the first white space or comma of `X-Forwarded-For` or `X-Real-Ip`. A client that sent `X-Forwarded-For: 203.0.113.7 GET /health 200` put all of it into the line, so a parser that splits the line on spaces read a method, a path and a status that never happened. The value is not checked to be an address, so in a format with another separator, such as `|`, a client can still add fields.
- c5dfd62: With `consoleFormat: 'json'` and `fileFormat: 'json'`, the log file now gets the very line the console prints. The line was built once for each, so a value whose `toJSON` returns something else on the second call was logged with two values.
- c5dfd62: A name in `redactKeys` is now masked at the end of a joined key, as the built-in names are. With `redactKeys: ['nationalId']`, the values of `user[nationalId]` in a form or a query, of `user.nationalId` and of the SQL parameter `$nationalId` were logged in clear beside a masked `user[password]`. This covers flattened telemetry keys too: a plain `name` now also masks `service.name`, and a plain `id` masks `trace.id`. To keep those, list the full key instead: an entry that holds a dot, such as `user.name`, still masks only a key written that way.
- c5dfd62: With `autoRedact`, errors thrown from two lines of one function cost as much to log as errors from one line. They cost about three times as much, because each stack trace was checked for secrets again every time the other one had been logged in between.
- c5dfd62: With no `onError`, every transport that fails is named on stderr. The limit of one report every five seconds was shared, so of two transports that failed on every line only the first was ever printed. Each transport and each phase of an enricher now has its own limit, and so has the log file of each plugin in an app.
- c5dfd62: A vendor that answers `429` or `503` with `Retry-After: 0` is no longer retried without a pause. Some servers send `0` for a wait of under a second. Every batch then spent its retries at once, and a vendor that was over its limit for 400 ms cost all 640 waiting lines. The retry now waits for the usual backoff, as it does without the header.
- c5dfd62: On Elysia 1.x, a handler that returns an error, as in `return new Error('db is down')`, is logged with the status the client gets. With `aot: false`, inside `group()` or `guard()`, and in a second module that mounts its own plugin, the line was `INFO` with status `200` next to a `500`. With the plugin mounted on the app it had the `500` and no message. The line of a 4xx or 5xx now has the message and the error too, except behind a setup plugin, where it has the status alone. When a later `afterHandle` or `mapResponse` hook, or the error's own `toResponse()`, makes a 2xx or 3xx of it, the line is still an `INFO` line. In the layouts named first, a hook or a `toResponse()` that waits for a timer or for I/O is not waited for, and the line is as before. So is the line of a frozen error that has a `toResponse()`, inside `group()` or `guard()`.
- c5dfd62: A hook of a `.ws()` route that fails without `wrapWs`, and a socket message that does not match the route's schema, now get a log line with the plugin mounted on the app. They had none, and on Elysia 1.4 the client gets no reply to such a message either. With `aot: false`, inside `group()` or `guard()`, and in sibling modules, the line said `GET` with a `500` or `422` that no client was sent. It now says `WS` without a status, and a second message that fails with the same error object gets a line too. An `open` hook that fails at once has such a line next to the `101` of the upgrade, which was an `ERROR` with its error before. `disableWebSocketLogging` does not turn these lines off: with it, a `wrapWs` hook that throws now gets an `ERROR` line and a message that does not match a `WARNING` line. `logFilter` hides them.
- c5dfd62: A route that sets `set.status = 0` is logged as `ERROR` with the `500` the client gets. With `aot: false`, and in `group()`, `guard()` and modules that each mount the plugin, the line was `INFO` with the status `0`. On Elysia 2.0.0-rc.13, a `Response.error()` thrown in a module next to another that mounts the plugin was logged that way too.
- c5dfd62: A handler that returns or throws `Response.error()` is logged as `ERROR` with the `500` the client gets. The line was `INFO` with the status `0`, which is no HTTP status. Bun 1.3 does send the `0`, which a client cannot read, and the line has the `500` there too.
- c5dfd62: With `autoRedact`, as in the `prod` preset, `userAgentEnricher()` no longer logs `ua.browserVersion: '[REDACTED]'` for Chrome, Edge and Opera. They send a version such as `120.0.0.0`, which was taken for an IPv4 address. Such a value is now kept in any field or header whose name is `version` or ends in that word, such as `appVersion`. An address under any other name is still masked.
- c5dfd62: A built-in enricher passed without a call, `enrichers: [geoEnricher]` instead of `geoEnricher()`, is now reported through `onError` with `sink: 'enricher'`. It added no field, and its source code was printed on every text line.
- c5dfd62: An option with a misspelled name, or one written beside `config` instead of in it, is now named in a `console.warn` at startup with the option it resembles. It was ignored without a word, so `config: { autoRedacted: true }` or `logixlysia({ autoRedact: true })` left passwords in the log. An instance of a class is not checked, since it has fields of its own. Nor is a field beside a `requestId.generator` or `sampling.tail.keep`, which can read it, unless its name resembles an option. A string, a number, an array or `true` in place of the options or of `config` now throws a `TypeError`. `false`, `0`, `NaN` and an empty string still count as unset, as `process.env.LOGS && { … }` can give one of them. `logixlysia(null)` threw the text of a JavaScript error, and now throws the same `TypeError` as the others.

## 6.21.0

### Minor Changes

- 3ef6a22: `deploymentEnricher()` now finds the commit on Railway (`RAILWAY_GIT_COMMIT_SHA`) and Render (`RENDER_GIT_COMMIT`), and the region on Railway (`RAILWAY_REPLICA_REGION`), without options. The new variables are read last, so an option or a variable it already read still wins. Render documents no region variable, so pass `region` there.

### Patch Changes

- df34aa9: A burst of lines with a small `logRotation.maxSize` no longer takes memory that grows with the square of the burst. With 40,000 lines of 100 bytes and `maxSize: '1k'`, a process that starts at 60 MB grew above 1.2 GB. It now stays near 120 MB.
- df34aa9: `log.error(new String('text'))` logs the text. It logged `Non-Error object` with the source of the string's own `link` method as the link of the error.
- df34aa9: On Bun 1.3, a text line no longer prints a raw byte order mark that follows half a surrogate pair, as a client can send with `"\ud83e\ufeff"` in JSON. A text in Thai, Chinese or Japanese that has a line break is cleaned about five times as fast.
- df34aa9: The console no longer prints an error again when its `cause` leads back to it, as in `error.cause = error`. It printed such an error up to three more times.
- df34aa9: Failures are reported on stderr again after the wall clock was set back. The limit of one report every five seconds counted from the later time, so an hour's step back kept a broken log file, transport or redaction model quiet for an hour.
- 98d6c0b: A `console.error` that throws, as some test setups install, no longer turns a request into a 500 or makes `flushLogixlysia` reject when no `onError` is set.
- df34aa9: A context with very many fields no longer loses its console line. From about 650,000 fields on Bun and 130,000 on Node the line was replaced by a `RangeError`, and an object of that size inside the context was printed as `[Unserializable]`.
- df34aa9: `geoEnricher()` and `traceparentEnricher({ tracestate: true })` no longer leave the first part of a secret in the record when it stands where a long header value is cut. The word at the cut is dropped.
- df34aa9: A failure that the logger reports on stderr, such as an enricher that throws, can no longer clear the terminal or print what looks like a log line of its own. Control characters in it are escaped or removed as they are in text log lines, and every line after the first is indented by four more spaces.
- df34aa9: `flushLogixlysia(options)` right after `app.handle()` now also sends the line of a request that a hook answered, or that failed with an error that has its own `toResponse()`, with `aot: false` and inside `group()` or `guard()`. Elysia lets the plugin write those lines a moment after the answer, so the flush missed them. With `aot: false` it still misses the first request of a process if an `onRequest` registered before the plugin answers it, or if its body does not parse and its route is in a second module that mounts its own plugin.
- df34aa9: A log line is no longer joined to a half-written one when the end of the log file cannot be read. It starts on a line of its own. A file that this process may write and not read is still continued as it was left.
- df34aa9: A handler that removes the request id header from `set.headers`, or gives it another value, now has the last word wherever the plugin is mounted. With `aot: false`, inside `group()` or `guard()`, and in sibling modules, the plugin put its own id back.
- df34aa9: A line that tail sampling holds back no longer shows an edit made after the call to a value nested about 64 levels deep. The text console showed one at any depth past that when `contextDepth` was higher.
- df34aa9: With the plugin mounted on the app, a request had no access line when a hook read the first value of a returned generator and then answered with something else. It now has one, with the status the client got.
- df34aa9: `error.at`, the `at` line under a `Caused by:` and the frames of a Sentry issue no longer come from a line of the error's own message or name. A client that sent `at /etc/passwd:1:1` on a line of its own chose the place the log showed, and 50 such lines left no real frame in the issue. An error whose message the app replaced after its stack was read can still show such a line, because the stack keeps the old message.
- df34aa9: A log file that a full disk or a file size limit cuts short after it passed `logRotation.maxSize` is now rotated. It never was, so every later line was lost, also after a restart or after one rotation that failed, and `maxFiles` never freed the old files that filled the disk.
- df34aa9: A log file that fails to close, as a network disk does after a write it lost, is now reported to the `onError` of the app that wrote it, with `sink: 'file'`. `flushLogixlysia(options, { close: true })` dropped that error, while a transport that failed to close was reported.
- df34aa9: A Datadog log with a very long message and several other large fields, such as `hostname`, `service` and a tag, is now cut until it fits the 1 MB limit. It could stay up to a few kilobytes over.
- 98d6c0b: A transport whose `minLevel` starts to throw after the plugin was created is reported through `onError`, and the transports after it still get the record.
- df34aa9: An iterator that a handler returns, such as a pub/sub subscription or a cursor, is told to stop as soon as its client leaves, if it has given a value. The plugin held that call back until the iterator gave another one, so a quiet subscription kept its listeners for good. On Bun 1.3, an iterator whose client leaves before the first value is still never told, with or without the plugin. `useLogger()` now also works in the cleanup of a generator whose client left.
- df34aa9: A record that cannot be turned into a line for the log file, such as one with a getter that throws, now reaches `onError` with `sink: 'format'`. It was left out of the file without a report, and with the console off it was gone altogether.
- df34aa9: A line replayed by tail sampling now shows what the `toJSON` of an array returns, and that of an object whose `toJSON` is not enumerable, as a line written at once does. Both were replayed with their raw contents, even when that `toJSON` was there to hide them.
- df34aa9: With `requestId` on, as in the `prod` preset, a client now gets the answer your app gives, with only the id header added. Elysia builds a new `Response` from the one a route returns as soon as a header is set outside of it, and the plugin set one. So `new Response('hi')` lost its content type and a browser downloaded it, a part of a file became the whole file on Bun before 1.4, an answer with several `set-cookie` headers kept only the last one on Node, and a body that came from `fetch()` was read as text, which broke images and other binary files. This needs the plugin mounted on the app, and no other header set through `set.headers`, as a CORS plugin does. With one, with `aot: false`, or inside `group()` or `guard()`, only a body from `fetch()` that a handler, a `beforeHandle` or a mounted app returns stays intact, and not even that behind a setup plugin on Elysia 1.x. The request ID page lists what else changes there.
- df34aa9: An HTTP/1.0 request without a `Host` header, as some health checks send, was logged on the console and in the log file with its whole query string even though `logQueryParams` was off. Its path was also matched against `logFilter` and the sampling globs with the query still on it. The query is now cut off as for any other request.
- df34aa9: With `useAsyncLocalStorage: true` and the plugin inside `group()` or `guard()`, `useLogger()` on Bun before 1.4 could return the logger of another request. A hook registered after the plugin then wrote its line into a request that was still running, and so did a timer that belongs to no request. Both now get the logger that writes nothing, as documented. In code that awaits one `app.handle()` after another, as a test does, such a hook can still get the logger of the request before. The request context page tells when. A request that a client sent while the entry file still waited at a top-level `await` also ended the whole process with a segmentation fault, and no longer does. An entry file that waits for its own `app.handle()` at the top level still ends that way: call it from a function that the file does not wait for.
- df34aa9: With `issues: true`, the Sentry transport no longer throws after it took the log when the status of a raw error cannot be read. The log is sent, and no issue is opened for it.
- df34aa9: With `aot: false`, a request whose handler sets `set.status` to `null` is logged with the `500` the client gets. The line said `200`.
- df34aa9: A handler that returns a `Response` over a file, a `Blob` or a form and writes the content type to `set.headers` now has that type sent. With `aot: false`, inside `group()` or `guard()`, and in sibling modules, the client got the type Bun picks for the body instead.
- 7d700ed: With `autoRedact`, a URL quoted in a message or an error now hides its whole password when the password holds a raw `@`. `postgres://app:p@REST@localhost:5432/db` was logged as `postgres://app:[REDACTED]@REST@localhost:5432/db` and is now logged as `postgres://app:[REDACTED]@localhost:5432/db`. The password behind a user name that holds an `@`, as in `postgres://ops@corp:…@localhost/db`, is masked too. Compact JSON with a port and an email, such as `{"url":"http://localhost:3000","code":500,"to":"a@x.io"}`, now loses only the email: the text from the port to the `@` was read as a password. A raw `/`, `?`, `#` or space still ends a password, so percent-encode those.
- df34aa9: A log line that waits for the disk no longer keeps its record and a second copy of its text in memory. 500 records of 20 KB behind a slow disk held 23 MB and now hold 14 MB.
- b9edd00: An `AggregateError`, such as the one `Promise.any` throws when every promise rejects, now logs the errors it holds. Its line used to have no reason at all when the error had no message of its own. The console prints each inner error as a `Caused by:` line, and the JSON line and transports get them in `error.errors`, down to the same three levels as `cause`. One line lists at most 10 of them, those inside a nested `AggregateError` included, and an entry such as `... and 40 more` counts the rest. An `AggregateError` without a message is logged as `2 errors: replica a: ECONNREFUSED`, the count and the first reason. Inner errors are redacted like any other error, and an `errors` field on any other error is treated as before. An `AggregateError` inside a context object is written to JSON with its errors too, 10 at most over all context fields; the text console still prints only its message there. An error whose `errors` getter throws is now logged with its own message, where it was logged as `Validation failed (request)`.
- 74f41cf: `ai.tokensPerSecond` no longer counts reasoning tokens. The rate is measured from the first text to the end of the stream, but it divided all output tokens by that time, and a reasoning model makes most of its tokens before the first text. A stream with 2,000 reasoning tokens and then 20 text tokens in 200 ms was logged as about 10,000 tokens per second and is now logged as 100. The number drops for reasoning models, so adjust any alert or chart built on it. It is left out when the provider reports no tokens besides reasoning, and it is unchanged for a call with no reasoning tokens. `ai.outputTokens` and `ai.reasoningTokens` stay as they were.
- df34aa9: An app can answer a request with what its own `app.handle()` returned for another route. With `requestId` on, the client then got the id of that inner request, while the line of its own request had another one. It now gets its own when a handler or a `beforeHandle`, `afterHandle` or `mapResponse` hook answers that way, unless the app runs with `aot: false` or has the plugin inside `group()` or `guard()`. In an app that mounts the plugin through a setup plugin on Elysia 1.x, that needs an app that sets no other header through `set.headers`.
- df34aa9: A handler can return an object whose `next` getter throws while an `onAfterHandle` or `mapResponse` hook of the app answers in its place. The plugin read that getter first, and the client got a `500`. It now gets the answer of the hook.
- df34aa9: An error that a handler throws, or that `log.error(err)` gets, takes less memory to log. With `autoRedact`, logging an error with five causes allocates less than half of what it did, so an app that logs many errors at once collects garbage less often.
- df34aa9: An app can have a field named `error` in its context, from `decorate()` or a `derive`. On Elysia 1.x with `aot: false`, inside `group()` or `guard()`, or in a second module that mounts its own plugin, a request that a `derive` or `resolve` answered was then logged with that field as its message and error, as if it had failed. The line now shows what happened.
- df34aa9: On Bun 1.3, logging an error whose `name` or `message` is a symbol no longer crashes the app. Bun cannot write the stack of such an error, so its line has none.
- df34aa9: On Elysia 1.4 some iterators were streamed only because the plugin was there, and now get the answer that Elysia alone gives. When the response has a header or a status other than `200`, Elysia sends an object literal with a `next()` as JSON. A database cursor whose `next()` gives a document, not a `{ done, value }`, is not streamed at all, so read it in an async generator: `async function* () { yield* cursor }`. A body with nothing but a `next()` method, which Elysia streams too, now gets its line when it ends, with the error if it fails. With `aot: false`, inside `group()` or `guard()`, or in a second module that mounts its own plugin, the line is still written when the handler returns, as a success.
- df34aa9: `aiMiddleware` gives your app whatever the model returned. An answer with a part that is not an object, such as `null` from a broken gateway, made the model call or its stream fail inside the middleware.
- df34aa9: While a vendor is down, a request that fails now costs one batch (`maxBatchSize` records, at least 20) and no longer all that waited, up to 500. With ten records a second and a vendor that hangs for a minute, 60 to 80 of 600 records are lost where it used to be 335 to 493. A vendor that refuses the connection, or answers with an error at once, still costs about as many records as before, because each batch fails right after its retries. An outage also takes less CPU and memory.
- 98d6c0b: A disk that fills up while a rotated log is compressed no longer costs the whole file. On Bun 1.3 the archive could end early without an error, and the rotated file was then deleted, so every line in it was gone and `onError` heard nothing. The cut archive is now removed, the rotated file stays, and `onError` gets the failure.
- 98d6c0b: A hook written as an `async` function can no longer end the process when it fails. `onError`, an adapter's `onError` and `onDropped`, `sampling.tail.keep`, `requestId.generator` and `waitUntil` had their throws caught, but a promise they returned was left alone, and on Node a rejection nobody handles stops the app. A rejected `keep` is reported to `onError` with `sink: 'sampling'` and a rejected `waitUntil` with `sink: 'shutdown'`, as when they throw. `keep` and `requestId.generator` must still answer synchronously.
- df34aa9: A `text/event-stream` or `application/x-ndjson` response whose stream sends a chunk that is neither text nor bytes, such as an object that did not go through `JSON.stringify()`, now gets an `ERROR` line that says so. Bun ends the answer at such a chunk, and the request was logged as a success or had no line at all. With `aot: false`, inside `group()` or `guard()`, or in a second module that mounts its own plugin, the line is still written when the handler returns, as a success.
- df34aa9: A request for a stream is now logged when its client leaves before the handler returns. For a generator, or a `Response` over an event stream, such a request had no line at all on Bun before 1.4. Its line is now written when the response is created.
- 1833b50: `geoEnricher` now reads Cloudflare's city names as UTF-8. Cloudflare sends `cf-ipcity` as raw UTF-8 bytes, so `São Paulo` was logged as `SÃ£o Paulo` and `กรุงเทพ` was unreadable. A dashboard that groups by `geo.city` will see the correct names as new values. City names from Vercel and Netlify are decoded as before. A Cloudflare or Vercel name longer than 128 characters is no longer cut in the middle of a surrogate pair, such as an emoji.
- 8520b0e: An error with a 4xx status that you log yourself, such as `log.error(new HttpError(404, 'no user'))`, no longer opens an issue in Datadog Error Tracking. The Datadog adapter added `error.kind` to every `error` record, and Error Tracking opens an issue for any error log that has it. It now leaves `error.kind` out when the record's `status`, or else the error's own, is 400 to 499, which are statuses the Sentry adapter keeps out of Issues too. The log itself is still sent as `error`, and a plain object logged with its own `kind` or `stack` keeps it and still opens an issue.
- 98d6c0b: The Datadog transport now keeps a log under 1 MB when a reserved field such as `http` or a field name is what makes it large. It cut the message away and still sent more than Datadog accepts.
- df34aa9: `withRedaction` no longer replaces an object with `[Unserializable]` when its `Symbol.toStringTag` is `String`, `Number`, `Boolean` or `BigInt`. It is redacted field by field, like any other object.
- df34aa9: `withRedaction` shows the model what the `toJSON` of a function returns. It passed a function on as it was, and the JSON a transport writes then held that text in clear.
- df34aa9: On Bun before 1.4, a `Response` over an async generator or a `type: 'direct'` stream, sent as `text/event-stream` or `application/x-ndjson`, no longer takes the server down. The plugin read such a body to see where it ends. When the body failed, Bun ended the whole process, and when it waited between two chunks, the process stopped answering. When a server receives the request, the plugin now leaves these bodies to Bun, so the client gets the answer it gets without the plugin, and the line is written when the response is created. Nothing changes on Bun 1.4, or for a request without a `host` header that you build yourself and pass to `app.handle()`.
- df34aa9: `autoRedact` now masks an email address with letters outside ASCII, such as `josé@example.com` or `info@müller.de`, an encrypted JWT with five parts, and an unsecured JWT with no signature. A JWT right after an `@` is masked whole; the end of its signature stayed in the log. One percent escape that is not valid in a URL path no longer turns off masking for the rest of its segment.
- df34aa9: With the plugin mounted on the app, a request that ends without a response is logged with the `204` the client gets, not with `200`. On Elysia 1.x this happens when a `beforeHandle` returns `null`, for example from a cache that has no entry. Inside `group()` or `guard()`, or in a second module that mounts its own plugin, the line still says `200`.
- df34aa9: A field that holds an empty object, such as `context.prefs: {}`, now reaches the vendors that take flat attributes (ClickHouse, HyperDX, OTLP, PostHog, Sentry). It is sent as the text `{}`, the way an empty array is sent as `[]`. It was left out before.
- df34aa9: An enricher now reads the response headers under the lower-case names the client gets for every request. With `aot: false`, inside `group()` or `guard()`, in a second module that mounts its own plugin, and for a generator handler anywhere, it got the names as the handler had written them. When a handler wrote `X-Cache` or `Set-Cookie`, the documented `headers['x-cache']` and `headers['set-cookie']` were missing there. So were all the headers of an object that the handler assigned to `set.headers`. On Elysia 2 it also gets every cookie of `set.headers` next to one of the `Response`.
- df34aa9: A transport sends each entry within `flushIntervalMs` again when no `Retry-After` holds it back. After such a wait an entry could wait up to twice as long, a batch that filled during the wait sat out one more interval, and a batch split after a 413 did not end the wait although its second half was delivered.
- df34aa9: An app can mount the plugin through a setup plugin, as in `app.use(new Elysia({ name: 'setup' }).use(logixlysia()))`. The line of an error in one of its routes then had the status and nothing else. It now has the message, the error with its stack, and the `code`, also when the `onError` of the app answers it. The line of a generator is now written when its body ends, with the duration and the context of the whole stream, and `useLogger()` works in that body. A `404`, a body that does not parse, and on Elysia 1.x some failures of files and generators still have a line without a reason. The usage page has a section on setup plugins with the list.
- df34aa9: On Elysia 1.x with `aot: false`, an error next to an `onError` hook that awaits was logged as `ERROR` with status `200`, whatever the client got, and a thrown `status()` as a success. When the hook came before the plugin and did not answer, a second line followed. Such a request now has one line, with the status that Elysia sends when the hook does not answer. Inside `guard()`, an error next to an awaiting hook that does not answer had two lines as well, and now has one.
- 98d6c0b: `autoRedact` and `redactKeys` now mask what an error's own `toJSON` method returns. An error whose `toJSON` reads the original error, as an arrow function does, or gives a field a secret name, as in `{ password: this.input }`, was written as the method returned it. A `password=…` in the text of the `message` or `stack` it returns is masked too, as it is on the error itself.
- df34aa9: A handler that returns a part of a file, such as `Bun.file(path).slice(0, 1024)`, is logged with the `206` the client gets. Bun sets that status after the response has left Elysia, so the line carried the handler's own, usually `200`. With `aot: false`, inside `group()` or `guard()`, or in a second module that mounts its own plugin, it still does.
- 98d6c0b: With `useAsyncLocalStorage: true` on Bun 1.3, a request that returned or threw a `Response`, or answered with an event stream, is no longer kept in memory after it finishes.
- 98d6c0b: `flushLogixlysia` right after `app.handle()` now sends the line of a request that failed, also with `aot: false` and inside `group()` or `guard()`. That line is written a moment after the response, so the flush missed it, and a process that froze or exited next lost it.
- df34aa9: An app can freeze `set.headers` with `requestId` on. The plugin threw when it wrote the id, so the client got that error in place of the app's answer, or the request got no line.
- 98d6c0b: A full disk no longer spoils the first line written after it. The disk takes the part of a write that fits, so the log file stopped in the middle of a line, and the next line was joined to it, which made both unreadable as JSON while the logger counted the second one as written. The next write now starts on a new line. The same holds for a file that a crashed process left in the middle of a line, when this process may read it. `onError` is now called only for the lines that did not fit, not for every line of the write that failed.
- df34aa9: With `useAsyncLocalStorage: true`, `useLogger()` in the body of a generator handler now always belongs to its own request. On Elysia 1.4, with `aot: false` or with the plugin mounted inside `group()` or `guard()`, it wrote into another request that ran at the same time, or wrote nothing.
- df34aa9: A generator that a handler returns inside `status()`, such as `status(201, generate())`, is now logged when its body ends, like a generator returned by itself. Its line was written at the start as a success, so it held no duration of the stream, no error the body failed with, and no context merged while the body ran. The client gets the same answer as before. With `aot: false`, inside `group()` or `guard()`, or in a second module that mounts its own plugin, the line is still written when the handler returns, as a success.
- 98d6c0b: A path glob with stars in several segments, such as `/files/*-*/*-*.png`, can no longer be made slow by a request path. One GET with a 2,000 character path could block the process for seconds. Matching now costs at most the length of the path times the length of the glob, for `logFilter`, `logFilter.accessLine` and `sampling.tail.paths`. Every glob matches the same request paths as before.
- df34aa9: A request whose JSON holds half of a surrogate pair, such as `"\ud83d"`, can no longer cost the other records of its batch. Some JSON parsers refuse that escape and the whole document with it, so the adapters now send U+FFFD in its place.
- 28f0482: On Bun 1.5, a `HEAD` request for a returned `Bun.file()` is logged with the status the client got. A missing file was logged as a `200` without an error while the client got a `404`, and a part of a file was logged as a `200` instead of a `206`.
- 98d6c0b: A `HEAD` request to a `.head()` route that answers with a stream gets its access line.
- df34aa9: `createHttpTransport` copes with more of what a JavaScript caller does. A `rejected` that returns a rejected promise no longer ends the process, a `body` that throws `undefined` fails the flush, a `body` that empties its list no longer sends an empty request again and again after a 413, and a `url` with credentials works without `headers`.
- df34aa9: With `autoRedact`, a secret after a line break or a tab in the name of a `runJob` or `log.fork` is now masked, and so is one that the length limit of the name cuts in two. The line of a fork also masks the path of its parent, in `parentRequest`, as the parent's own line does. An encoded address there, as in `/u/jo%40x.com`, was logged in clear.
- 98d6c0b: A JSON log line escapes U+0085, so a reader that splits on Unicode line boundaries, such as Python's `splitlines()`, no longer cuts a record in two.
- df34aa9: On Elysia 2, an `afterHandle` hook registered after the plugin now runs when a handler returns a generator, as it does without the plugin. The plugin answered its own hook with a wrapped generator, and Elysia 2 skips the hooks that follow one with an answer. When such a hook sends an event stream in place of an `sse()` generator, the request now also gets its access line.
- 98d6c0b: A log file that opens but cannot be inspected is closed again. Each attempt left a file descriptor open, so a failing disk could use up the process limit.
- df34aa9: With `autoRedact`, a process no longer holds on to large texts it has logged. The name of a `name=value` pair in the text of an error was kept in a cache as a slice, which kept the whole text in memory, for up to 1,024 names. An error that quoted a 1 MB request body could hold that megabyte until the cache was emptied.
- df34aa9: A user id that is a `URL` object is no longer sent as the user's id when an email in its query was masked, or when it is a `mailto:` URL. The mask is percent-encoded in a URL, so it was not seen, and Datadog, PostHog and Sentry took every such user for one person.
- df34aa9: A `logRotation.maxFiles` count now keeps the newest files when some of them are compressed and their last lines fell within a millisecond of each other. Compression shifts the time of a file by up to a millisecond, so an older log could be kept and a newer one deleted.
- 993b495: With the plugin mounted on the app, a handler that returns `Bun.file(path)` or Elysia's `file(path)` for a directory, or for a file that is missing or cannot be read, is now logged with the status the client gets and the `ENOENT`, `EACCES` or `EISDIR` error. Bun opens the file after Elysia has produced the response and answers 500 (404 or 403 from Bun 1.5), while the line said `INFO` with the handler's own status, so alerts and tail sampling saw a success. These requests now appear as `ERROR` or `WARNING` lines. Inside `group()` or `guard()`, with `aot: false`, or for a file you wrap in a `Response` yourself, the line still has the handler's own status. The formatting page lists the other cases. With `autoRedact`, the error leaves the file's path out.
- df34aa9: A wrong type inside `sampling`, `logRotation` or `logFilter.accessLine` now throws when the plugin is created, with an error that names the option. `sampling: 0.1`, `logRotation: '10m'`, `logRotation: { compress: 'true' }` and `accessLine: ['/health']` were accepted and did nothing, and `maxSize: true` failed with an unclear `trim is not a function`. An array in place of an object throws as well. `false` still turns `sampling`, `sampling.head`, `sampling.tail` and `logRotation` off, but `logFilter.accessLine: false` throws, because it never turned the access lines off.
- df34aa9: `useLogger()` without `useAsyncLocalStorage` no longer prints its warning to stderr in production. The published build printed it whatever `NODE_ENV` was.
- ed7fa57: `autoRedact` now masks two more kinds of key names. A name with a number after it is read without the number, so `password2`, `API_KEY_2` and `ssn_2` are masked like `password`, `API_KEY` and `ssn`. A `_` or `-` around a name is ignored too, so `__session` is masked. A name written as one word is masked when it ends in `password`, `passwd` or `secret`, or is a common token or key name, such as `PGPASSWORD`, `clientsecret`, `accesstoken` or `privatekey`. This covers object keys, headers, query parameters and objects logged through `store.pino`. Names such as `maxTokens`, `cache_key2`, `publickey` and `idempotencykey` stay readable. A name that matches is masked even when it holds no secret, so `token0`, `token1`, `sig1`, `session-1`, `invalidtoken` and `showpassword` now lose their value, unless it is a boolean, `null` or `undefined`. `store.pino` masks a boolean or `null` too.
- 98d6c0b: `withRedaction` drops and reports only the record whose `withCallGroup` returned nothing. Every record after it was lost without a report, and on Node the process could exit.
- df34aa9: A WebSocket `open` hook wrapped with `wrapWs` that throws gets one `ERROR` line. The line of its upgrade request, which the client had seen answered with `101`, carried the same error, and now stays at `INFO`.
- df34aa9: An `Error` in a context value with a field whose getter throws keeps the rest of its fields in JSON. Without `autoRedact` the whole error was logged as `[Unserializable]`.
- 98d6c0b: With `aot: false`, a WebSocket hook that is wrapped with `wrapWs` and throws gets one `ERROR` line. The plugin also wrote a `500` line for the upgrade request, which the client had seen answered with `101`. A hook that is not wrapped is still logged that way.
- df34aa9: An error thrown inside `guard()` after the access line was written, for example by an `afterHandle` hook, now has one error line. Elysia runs the error hooks twice for it there, and the plugin wrote both.
- df34aa9: An app can have one plugin inside a `group()` or `guard()` and another in a module after it. Every request of the group then had two access lines, one from each plugin, and on Elysia 2 every request of the app had two. Each request now has one line, from the plugin of its own route.
- df34aa9: A module can have its own plugin while the app uses another one after that module. An error thrown in a route of the module, or in a `derive` before its plugin, then had two access lines, one from each plugin. It now has one, from the plugin of the module.
- df34aa9: A request that a `derive`, a `resolve` or an earlier `onError` answers in a module that mounts its own plugin now has one line and not two. The plugin of that module writes it, with the status and the request ID the client got. The line of a request that ends before that plugin sees it, such as one with a body that does not parse, now has that ID too, and the fields the plugin's enrichers read from the request. With `aot: false`, an error that an `onError` answered with a `Response` is now logged with the status of that `Response` and not with `200`. A `Request` object that such an app handles again, as a retry can do, has one line each time.
- df34aa9: An app that handles one `Request` object several times at once, or again from one of its own hooks or handlers, now keeps the runs apart. Each has one line, with its own status, context, duration and request ID, and the lines that its handler writes have that ID too. Before, a run could lose its line, or show what belongs to another one. The same holds for an app that hands its `Request` to another app that logs, also when both use one plugin. With one plugin in both on Elysia 1.x, `store.logger` can still write to the request of the other app just after that one failed, if the other app runs with `aot: false` or has the plugin inside `group()` or `guard()`. `log` does not.
- df34aa9: Two `logFilePath` values for one file, one of them a symlink to that file or a path through a symlinked directory, now share one writer. Each had its own, so when one rotated and compressed the file, the other kept writing to a file that was then deleted, and its lines were lost without a report. A rotation now renames the file that a link leads to and keeps the archives beside it. It used to rename the link, so the next lines went to a new file where the link had been.
- df34aa9: The OTLP adapter sends the `headers` a JavaScript caller gives as a `Headers` object, a `Map` or a list of pairs. It left them out without an error, so a vendor refused every batch as unauthorized.
- f92a365: `createPostHogTransport` now sends `$geoip_disable: true` on its events. PostHog looked up the address an event came from, which is your server's, so each log line with a `userId` moved that person to the data centre's city. The `$geoip_*` properties that held the server's location stop appearing on new events, and logs no longer change a person's location. To get a location, put the client's address in a top-level `$ip` field of the record. A `$geoip_disable` you set there yourself is kept.
- df34aa9: `withRedaction` no longer runs an object that has a `then`, such as a database query you logged without `await`. It ran the query and delivered its rows without redaction, and when the query never answered, no later record was delivered. A `String` object is now redacted as the text that its own `toString` returns, and a promise for a model that rejects before the first record no longer ends a Node process.
- 98d6c0b: The response still carries the request id when a handler assigns a new object or a `Headers` instance to `set.headers`.
- df34aa9: With `useAsyncLocalStorage: true` and `aot: false`, code that calls `app.handle()` in a loop, such as a queue worker, kept every request it had sent in memory until the loop ended. Each one is now released when it finishes.
- df34aa9: An app can assign one headers object to `set.headers` from every request, in a hook before the plugin. One `log.discard()` then hid the line of every later request, and with `requestId` on they all got the id of the first. Each request now has its own line and id. Only an answer that the app itself builds from that same object, such as `new Response('hi', { headers: shared })`, can still carry the id of the first request. An error in a module that mounts its own plugin also got two lines when a hook before the module assigned `set.headers`, and now gets one.
- df34aa9: With `autoRedact`, the URL of a request sent to an IP address, such as `http://10.0.0.7:3000/health`, is masked in about a quarter of the time. The address is written as one `redacted`, also when a pattern of yours matches only a part of it.
- 98d6c0b: `logRotation.maxFiles` recognizes the file it just rotated when the log is in the root directory, as in `/app.log`, so a clock set back cannot make it delete the newest file there.
- 98d6c0b: `logRotation.maxFiles` no longer deletes a rotated log and keeps the broken archive beside it. A process killed while it compresses leaves both, and the archive is the newer of the two, so counting them as two files deleted the readable one. The two now count as one file and are deleted together when their turn comes.
- df34aa9: `logRotation.maxFiles` now reports a rotated file it cannot inspect. It skipped the file without a word, so on a failing disk old files piled up and `onError` was never called.
- 98d6c0b: `logRotation.maxFiles` now reports a log directory it cannot list. The error was read as an empty directory, so old files piled up and `onError` was never called.
- 98d6c0b: A clock set back while a transport waits for a `Retry-After` no longer stretches the wait. The queue could stop sending on its own for as long as the clock had moved.
- df34aa9: A rotation or a compression that cannot look at its log file, as on a failing disk, is now reported to `onError` with `sink: 'rotation'`. Any such error was read as a missing file, so the log grew past `maxSize` or stayed uncompressed without a word.
- d350e13: With `autoRedact`, a secret that error text quotes as `name=value` or as a JSON string is now masked. `invalid dsn host=db password=abc` is logged as `invalid dsn host=db password=[REDACTED]`, and `upstream 400 body: {"client_secret":"abc"}` as `upstream 400 body: {"client_secret":"[REDACTED]"}`. A quoted value is masked whole, also in a connection string such as `Server=db;Password="a b";Encrypt=true`. This covers the `message` and `stack` of an error, of its causes and of the errors an `AggregateError` holds, an `error` or `err` in the context of a log call, and the message of a line that carries an error: a thrown one, one under those two names, or an `Error` object under any other context key. It uses the built-in key names and your `redactKeys`. Other messages and context values are masked as before.
  
  A JSON number or list, and `name: value` outside JSON such as `{ password: 'abc' }`, are not masked. Neither are the other fields of an error, such as `detail` or `why`, which are checked like any other value.
  
  Sentences such as `password: must be at least 8 characters` stay readable, and so do SQL parameters written `$1` or `:name` and literals, as in `password = $1`, `token = :token`, `hasPassword=true` and `password=None`. An empty value in a quoted string, as in `GET "/cb?token=" failed`, leaves the rest of the line as it is. In JSON any text after such a name is masked, so a validation message such as `{"token":"is required"}` is logged as `{"token":"[REDACTED]"}`.
- dc43827: Sentry issues now get the right file name for two kinds of stack frame that have no function name. On Node an unnamed async frame, printed as `at async file:///app/server.mjs:6:40`, was sent with the file name `async file:///app/server.mjs`, and a frame in a folder such as `/my (old) app` was cut at the parenthesis. Neither path matched a source map or a source link. Sentry groups issues by their frames, so an issue with such a frame may show up once more as a new issue.
- df34aa9: With `issues: true`, the Sentry transport no longer throws when a JavaScript caller logs an error with `null` instead of fields.
- df34aa9: On Elysia 2, the access line of a WebSocket route in a second module that mounts its own plugin came from the plugin of the first module, without what the hooks of the route had told `log`. A second one followed once the socket got a message. The request now has one line, from the plugin of its own module.
- df34aa9: A file, a `Blob` or a string sent as `text/event-stream` or `application/x-ndjson`, or with the AI SDK's `x-vercel-ai-ui-message-stream` header, reaches the client as it does without the plugin. A range request gets only its range, and the answer keeps its length. Such a response is not a stream, so its line is now written when the response is created, also when the file is missing. With `requestId` on, this holds only for a plugin mounted on the app: with `aot: false`, or inside `group()` or `guard()`, such a file is still sent in chunks and as a whole.
- df34aa9: A `Response` over `Bun.file(path).stream()`, sent as `text/event-stream` or `application/x-ndjson`, is now logged when the file is missing, cannot be read or is a directory. The client got a `500`, but the request had no line. It now has an `ERROR` line with that status and the reason. With `aot: false`, inside `group()` or `guard()`, or in a second module that mounts its own plugin, the line still carries the handler's own status.
- 98d6c0b: A stream that fails with `undefined`, as `controller.error()` does, is logged as an error. With `aot: false`, inside `group()` or `guard()`, or in a second module that mounts its own plugin, the line is still written when the handler returns, as a success.
- df34aa9: Tail sampling holds what a handler logs until its request ends. In an app that mounts several plugins, `useLogger()` and `store.logger` can write through another one than the plugin of the route. Those lines were held and never written when that plugin sat in a `group()` or a `guard()`, or in an app with `aot: false`. They are now kept or dropped with the request. The `keep` function of that plugin also gets the `error` of the request. On Elysia 2 such lines now have the request ID.
- df34aa9: A request costs a few percent less CPU time on Elysia 1.4. The published build made Elysia wait for two hooks of the plugin on every request, although neither waits for anything. In a handler that calls `app.handle()` on an app with the plugin inside `group()` or `guard()`, `useLogger()` now returns the handler's own logger again afterwards, as the request context page says. An error that a `function*` handler throws before its first `yield` reached `onError` only because of that wait. Elysia 1.4 passes it on when the route has an async hook or the handler is an `async function*`, and answers with a bare 500 otherwise, with this plugin as without it.
- df34aa9: The context tree on the text console now has a row for a `Map`, a `Set`, a `URL`, `Headers`, an empty object and any other value without fields of its own. It printed nothing for them, not even the key. A `Buffer` or a boxed string gets one row instead of one for each byte or letter, and a class with a `toJSON` shows what that returns, as every other sink already did, instead of its own fields.
- df34aa9: With `autoRedact`, the first lines of an error's stack are masked exactly as its message is. A value that was masked in the message could stay in clear there, as in `user[password]=null&page=2`. A provider key right after a line of dashes, and the password of a URL that a key runs into, are now masked too. A pattern in `redactPatterns` no longer masks a marker again, which wrote `[[REDACTED]]`. Masking an error costs about half the CPU.
- 7d700ed: With `autoRedact`, the IPv4 host of a URL quoted in a message or an error is now masked like an address on its own: `fetch http://10.0.0.5:3000/x failed` is logged as `fetch http://[REDACTED]:3000/x failed`. A version after a slash, such as `Chrome/120.0.0.0` or `/v/1.2.3.4`, is still kept.
- 98d6c0b: A thrown `status()` of 400 or more that reaches the client as a 2xx or 3xx, from an `onError` redirect or in a stream that already started, is logged at its own level with its message. It was an `INFO` line without one. With `aot: false`, inside `group()` or `guard()`, or in a second module that mounts its own plugin, a `status()` thrown in a stream is still logged as a success. Inside `group()` or `guard()`, an `onError` that answers with a redirect `Response` still gives an `ERROR` line with `500`.
- c66a39d: With `autoRedact`, a trace or span id is no longer masked as a card number when its key is joined or belongs to a vendor. A decimal id that happens to pass the card check was kept under `trace_id` but masked under `dd.trace_id`, `trace.id`, `transaction.trace.id`, `trace.parent.id`, `x-datadog-trace-id` or `x-b3-traceid`, which broke the link from the log line to its trace. A card number under any other key, such as `order.id` or a `parent.id` on its own, is still masked, and `redactKeys` and `redactPatterns` still apply to an id.
- 98d6c0b: A custom transport whose `log()` returns something other than a promise, such as `log: (level, message) => lines.push(message)` in JavaScript, no longer causes an unhandled `TypeError` for each line, which ended the process on Node.
- df34aa9: A flush calls `flush()` once again on a transport whose `log()` returned the same promise as another transport's. The promise stayed listed for the first of them after it had settled, so every later flush called that transport's `flush()` twice, and the list held the promise for as long as the transport lived.
- 98d6c0b: `autoRedact` now masks an IPv6 address used as the host of a URL, as in `http://[2001:db8::1]/`, and an email in a `mailto:` URL object. Both were written as they came, because the URL setters ignore the value the mask assigned.
- df34aa9: `waitUntil` now gets its promise before the answer is out for a line that is written after it. With `aot: false` and the plugin on the app itself, with the plugin in `group()` or `guard()` of a compiled app, or with a plugin in each of its modules, that is the line of an error, of a body that does not parse, or of a promise that a handler returns from only some of its branches. `waitUntil` used to be called just after the answer, and a platform that had frozen the function by then lost the line. In an app with a plugin in each module, `waitUntil` now also gets a promise for what a route logs through another module's instance, as `useLogger()` does.
- df34aa9: Records that wait for a slow or failing vendor take less memory, and a log call takes about a third less time to hand one over. A record is copied once for all built-in transports, which share one text of it, and a request body no longer holds a second copy of the records in it.
- df34aa9: `autoRedact` now masks more of what JSON writes of a logged value. A secret stayed in clear when an object's own `toJSON` returned that object, when an error class read its `cause` or `errors` through a getter, when a function had a `toJSON`, and when a typed array had a `toJSON` or, with up to 1,024 items, a field of its own. An error whose getter needs a private field was logged as `[Unserializable]` and now keeps its message. `$password` and `@password` in the parameter object of an SQL query are masked like `password`.
- 323e98e: `userAgentEnricher` no longer reports PowerShell, Office and Outlook on Windows as `ua.os: 'ChromeOS'`. Their user agents contain the word `Microsoft`, which matched the ChromeOS pattern, and they are now logged as `Windows` when they name `Windows NT`, and without `ua.os` when they name no system. Chromebooks are still logged as `ChromeOS`.

## 6.20.2

### Patch Changes

- e2ed4b2: Logging an error costs about a third of the CPU it did while a vendor is down. With `autoRedact` on and three batching transports timing out, 200 concurrent failing requests took 138 ms and now take 34 ms at the median. The IPv6 rule no longer scans a stack trace that cannot hold an address, a full queue of errors is no longer read whole for each new one, and an entry the queue drops is no longer copied first.
- e2ed4b2: A long word outside Latin-1 no longer blocks the process on Bun. With `autoRedact` on, a logged string such as `https://` and 16,000 Thai letters took half a second, and time grew with the square of the length, so a request body that reached a log could stall the server. The same happened without `autoRedact` for an error message holding a line that starts with `at `. What is masked has not changed.
- e2ed4b2: A handler that returns a promise Elysia does not await, such as `return query.x ? 'no' : work()`, is now logged when that promise settles, with its duration and the status it ended with. With the plugin inside `group()` or `guard()`, or on a later plugin instance's routes, the line was written at once as `200`, so a rejection the client saw as a 500 was logged as a success and its error was lost.
- e2ed4b2: `logRotation.maxFiles` with a count no longer deletes the file it just rotated when the system clock was set back. Archives written before the change carry a later modification time, so the newest file ranked as the oldest and its lines were lost. The file just rotated is now always kept. Until the clock catches up, files rotated before it can still be deleted ahead of older ones.
- e2ed4b2: A line that tail sampling replays now shows a `Date`, `Map` or `Set` as it was when the line was logged, and a value that cannot be read becomes `[Unserializable]` in its own place. Before, changing one of them afterwards changed the line, and an unreadable value dropped it.
- e2ed4b2: With `autoRedact` on, `store.pino` no longer throws when a logged object holds a `URL`. Before, `store.pino.info({ target: new URL('https://example.com') })` threw a `TypeError` into the handler. The URL is printed as its text, with a password or token in it masked.
- e2ed4b2: `log.mergeContext()` and `log.error()` no longer throw into the handler when they are given a value that cannot be read, such as a revoked Proxy or an object whose getter throws. A field that cannot be read is logged as `[Unserializable]` beside the others, and a line whose own context holds one is still written.
- e2ed4b2: An error with a field that cannot be read, such as a `cause` that is a revoked Proxy or a `stack` getter that throws, is now logged with `[Unserializable]` in that field. Before, the whole error line of the request was lost and only a `format` failure was reported.

## 6.20.1

### Patch Changes

- db731e9: An adapter whose endpoint answers with a redirect, such as a `301` or a `308` from a proxy that moves `http://` to `https://`, now fails the batch after one request with `[logixlysia] <adapter> transport: HTTP 308, a redirect, which is not followed`. Before, it sent the batch three times with a wait between tries and then reported a network failure, the same message as a DNS or TLS error. Redirects are still never followed, so credentials cannot be forwarded to another host, and the error leaves out the `Location`.
- 658cbc7: AI calls made outside a request no longer pile up in memory. With `aiMiddleware(useLogger)` or `aiTelemetry(useLogger)` in a cron job, a queue worker or startup code, or with a resolver that throws or returns nothing, every call's tool names and tool runs were kept for the life of the process and copied on each new call, so such calls grew slower and the process grew larger. Nothing is kept for them now. Calls inside a request or a `runJob` job add up on its line as before.
- 554cd14: `userAgentEnricher` now reports an Android tablet's browser as `device: 'tablet'` instead of `desktop`. Android phones still report `mobile`.
- 93c2725: The Datadog adapter now sends `error.kind` on `error` records: the error's name, or `Error` when the thrown value has none. Datadog Error Tracking only picks up an error log that has `error.kind` or `error.stack`, so errors without a stack, such as `throw status(500, 'Order failed')`, `throw 'Order failed'` or a thrown plain object, now appear in Error Tracking, and errors with a stack get a type there. A team with monitors on Error Tracking may see new issues. A `kind` you set on the error yourself is kept, and 4xx responses still stay out of Error Tracking.
- 7c128b5: When it knows the commit and the repository, the Datadog transport now tags each log with `git.commit.sha` and `git.repository_url`, so a stack trace in a log links to the lines of your repository once Datadog's source code integration is set up. A tag with no value from any source is not sent. The commit comes from `DD_GIT_COMMIT_SHA`, or else from the record's `context.deployment.commit` that `deploymentEnricher()` adds, unless `DD_TAGS`, the `tags` option or the record's own `ddtags` already names a commit. The repository comes from `DD_GIT_REPOSITORY_URL`, or else from the GitHub Actions or Vercel git variables. A tag written in `DD_TAGS` wins over the GitHub and Vercel guesses and over the record's commit, `DD_GIT_COMMIT_SHA` and `DD_GIT_REPOSITORY_URL` win over `DD_TAGS`, and the `tags` option wins over every source. Whatever the source, a user name or token in the repository URL is removed.
- d27cfa9: The README now lists the tool and embedding records of `aiTelemetry`, finding `waitUntil` on Vercel by itself, and the Docker page. The docs and the editor hover for `aiTelemetry` say it needs AI SDK 7, and the `retries` hover says the OTLP-based adapters retry only 408, 429 and 502 to 504.
- 77ebeac: `flushLogixlysia()` now sends what a custom transport buffers at the end of a slow async `log()`. Before, the transport's `flush()` ran while that `log()` was still in flight, found nothing to send, and the entry stayed in memory after the flush resolved, so a function that froze or exited next lost it. A transport whose own `log()` was still pending when the flush began now has its `flush()` called once more after those calls settle, within the same `timeoutMs`. Every other transport's `flush()` is still called once.
- cdd1b58: `flushLogixlysia()` no longer waits for pending writes on transports outside `options`. A stalled transport in one app can no longer cause another app's flush to time out unless they share that transport. The flush still drains all file sinks.
- 3efeaa5: With tail sampling, a line logged after its request already holds `maxBufferedPerRequest` lines is now dropped without first copying it and the request's context. Before, every such line was copied and then thrown away, so a handler that logged thousands of head-dropped lines with a large context spent seconds on copies, even with `maxBufferedPerRequest: 0`. A rescued request still writes the same first `maxBufferedPerRequest` lines.
- 0be0e2f: An adapter entry logged with a `time` that is an Invalid Date, or not a Date at all, is now stamped with the current time instead of failing its whole batch. Before, one such entry made the batch throw while it was encoded, so every other entry in it was dropped with an opaque error such as "Invalid Date" or "Not an integer".
- bc367da: `createMemoryTransport` now evicts its oldest record in constant time once `maxRecords` is full. Before, every later write copied the whole kept list, so high-volume tests slowed as `maxRecords` grew; reads and `waitFor` still see records oldest first.
- af54f54: `autoRedact` now keeps a boolean, `null` or `undefined` under a built-in sensitive key name instead of turning it into `"[REDACTED]"`, so flags such as `hasPassword: true` or `mfaToken: null` stay readable and keep their type in the log backend. Strings, numbers, objects and arrays under those names are still masked, and a name you list in `redactKeys` is masked whatever its value.
- 1bda1ab: `autoRedact` now reads a run of capitals before a word as a word of its own, so a key name that starts with an acronym is checked by its words. Fields such as `DBPassword`, `JWTSecret`, `XSRFToken`, `IDToken` and `SSHPrivateKey` are masked instead of written in clear, in records, query names, headers and `store.pino`, the same as `dbPassword` and `jwtSecret` always were. A `redactKeys` entry is read the same way, so `db_host` now also matches `DBHost`.
- 3d0cdf1: `autoRedact` now masks more well-known names for a secret: `passphrase` (also as the last part of a name, such as `ssh_passphrase`), `cvc`, `cvv2`, any name ending in `encryption_key`, `master_key`, `auth_key` or `functions_key` (so `encryption_key`, `X-Auth-Key` and `x-functions-key` match), and the `Ocp-Apim-Subscription-Key` header. Names such as `pwd`, `credentials`, `subscriptionKey`, `cache_key`, `primary_key`, `auth` and `otp` keep their values.
- 3b0a9c4: With `autoRedact` on, a sensitive `name=value` pair is now masked outside a query as well: a session id in a path parameter such as `/app/page;jsessionid=…`, a token in a fragment such as `#access_token=…`, and the secrets of a form body logged as a string, such as `grant_type=refresh_token&refresh_token=…&client_secret=…`. Before, only a pair in a string that held a `?` was masked. As with a query, text that is not a URL can change where it holds `name=` for a sensitive name after `?`, `&`, `;` or `#`.
- 5a57f2b: With `autoRedact`, a log line is no longer lost to a format error when it holds an odd value. An error whose `message` is not a string (some libraries set it to an object) has that message masked like any logged value and written as text. A `message`, `name`, `stack`, `code` or other field whose getter throws is written as `[Unserializable]`, and so is a Proxy that throws on every read, such as a revoked one; the rest of the line is kept. A boxed string such as `new String('mail alice@example.com')`, including one with its own `Symbol.toStringTag`, is now masked like the string it holds, where before it was written out unmasked. A boxed number or boolean is written as its value. An error's `name` is now scanned like its `message`, so a token or email in it is masked.
- 2073a1f: `autoRedact` now checks the last part of a key joined by `.`, `[ ]` or `:`, ignoring a trailing index, as a key of its own. Fields such as `user.password`, `payment[cvv]`, `user.session_id`, `http.request.header.cookie`, `http.request.header.authorization` and `token[0]` are masked instead of written in clear text, while a sensitive word earlier in the key, as in `k8s.secret.name` or `jwt.alg`, does not mask it. The same applies to query-string names such as `?user[password]=…` or `?user.password=…`. Names you list in `redactKeys` are still compared as whole names, so a dotted entry still matches only a key spelled exactly that way.
- 98fa2ba: `logRotation.maxFiles` with a count now keeps the newest archives when two or more were rotated in the same millisecond. Such files share a modification time, and before, the directory listing's order decided which one was deleted, so a burst of logs that crossed `maxSize` twice in quick succession could delete a newer archive and keep an older one. Files with the same modification time are now ranked by the order they were rotated in.
- 5df3eba: A finished `Request` passed to `app.handle()` again now gets its own access line, timing, generated request id and merged context. Before, the second dispatch reused the closed first dispatch, so it wrote no line and kept the first dispatch's state.
- 985e16c: With `issues: true`, the Sentry transport's `flush()`, `close()` and the promise `log()` returns now wait for both the logs and the issue events to finish sending. Before, a failed event send (a 400, for example) settled `flush()` while the logs batch was still on the wire, so a serverless function that froze or a process that exited right after could lose those logs. The failure still reaches the caller as before.
- a85d728: With `issues: true`, a Sentry issue now shows the route it came from, such as `GET /orders/:id`, as its transaction, and its exception is marked `handled: true`, so the `error.handled` filter tells errors the server answered with a 5xx apart from crashes.
- 560bd0f: With `issues: true`, `log.error(error)` now sends a 4xx `error.status` to Sentry Logs without opening an Issue. A numeric response `status` still takes precedence.
- 25ddfe3: `createMemoryTransport` and `withRedaction` now keep the original log time even if the caller changes the supplied `Date` after `log()` returns. An invalid `Date` falls back to the time the transport received the record.
- f818780: A startup error about `logRotation` or `preset` now names the option and what it accepts, for example `logRotation.maxSize must be a positive number of bytes or a size such as '10m'`. A numeric string for `maxFiles` such as `'10'` now explains that a string is read as a duration and that a count is the number `10`, and an unknown `preset` lists the valid names.
- 3ab97a9: `autoRedact`, which the `prod` preset turns on, no longer masks a trace or span id that happens to look like a card number. An id under `trace_id`, `span_id`, `parent_span_id` or `traceparent`, in snake, camel or kebab case, and a `traceparent` request header keep their value when they have an id's shape, so the line keeps its link to its trace in the OTLP, Datadog and Sentry adapters. Your `redactKeys` and `redactPatterns` still apply to these fields.
- 4315d4f: Two kinds of streamed-response lines are now flushed through `waitUntil` before a serverless function can freeze. On Vercel with `waitUntil` left unset, a stream the client cuts now hands its flush over too: the plugin hands each flush to the `waitUntil` it saw when the request entered the plugin, and looks one up at the hand-off only when it saw none then, so an abort that runs outside the request's context, where Vercel gives none, no longer loses it. Leave `waitUntil` unset on Vercel to get this, because the `waitUntil` exported by `@vercel/functions` reads the request's context at the moment it is called and registers nothing from outside it. And whether the function is found or passed, a line the request writes after its final one, such as `ai call finished` from a text stream still being sent, now gets its own flush instead of waiting for the next batch interval. Lines written in the same tick share one flush, a line sampling drops hands nothing over, and a line a transport writes while such a flush runs waits for the batch interval. A line written after that flush settles by something it started, such as a timer, gets one more flush, and lines started by that second flush wait for the batch interval. A request that writes no late line hands over exactly one flush, as before.

## 6.20.0

### Minor Changes

- 6c8b794: `logixlysia/ai` exports `aiTelemetry(log)`, an AI SDK telemetry integration. Pass it as `telemetry: { integrations: [aiTelemetry(log)] }` and the request's `ai` context gains `tools`, with each tool's name, `durationMs`, `ok` and, when it threw, the error's name and message, and `embeddingTokens`, the tokens of every `embed` and `embedMany` call. Tool inputs and outputs are not recorded. Before, the line named the tools the model asked for but not how long they ran or whether they failed, and embedding calls left no trace.
- 940a709: `autoRedact`, which the `prod` preset turns on, now masks IBANs in log messages, context values and errors. An IBAN, written compact or in groups of four, is masked when it has its country's length and its two check digits hold, so an uppercase id such as `JP42K9X2M7QZ4H8R` and the words written after an IBAN stay as they are. If you added your own IBAN pattern to `redactPatterns`, you can remove it.
- 63f1dba: On Vercel the plugin now finds the current request's `waitUntil` by itself, so buffered adapter logs are flushed after each request, `runJob` job and `log.fork()`, within `flushTimeoutMs`, without passing `config.waitUntil` or installing `@vercel/functions`. Before, an app that did not pass it lost whatever was still buffered when the function froze. A `waitUntil` you pass still takes precedence, and nothing changes where Vercel's request context is absent, such as a long-running server.

### Patch Changes

- f46a8f0: `autoRedact` masks Maestro, Mir, RuPay, Verve, Elo and Troy card numbers again. Since 6.19.0 a number had to have the prefix and length of one of seven networks to count as a card, so full card numbers from these debit networks reached the console, log files and transports in clear.
- 7c236e4: A Datadog log over 1 MB with thousands of fields no longer blocks the process while it is trimmed: the fields to leave out are worked out from their sizes, so the log is serialized a few times instead of once per field. `logixlysiaTrimmedFields` names at most 50 fields, followed by an entry such as `... and 1930 more`; the `onError` report still gives the full count.
  
  A Datadog request now holds at most 1000 logs, Datadog's documented limit, even when `maxEntriesPerRequest` is set higher.
- a570be1: A failed transport, file write or log rotation with no `onError` now prints its message and stack on stderr. Before, Bun printed the line of minified code the error came from first, about 1 KB of it, so the message was hard to find in container logs.
- da62c17: A file transport with `logRotation.maxSize` now counts the bytes already in the log file it continues from its first write after start. Before, a restart under load could carry that file past `maxSize` by up to another `maxSize` before the first rotation; now every archive ends at most one line past the limit.
- 49ed31b: The OTLP and HyperDX adapters and the PostHog Logs transport now retry only the statuses the OTLP specification allows: `408`, `429`, `502`, `503` and `504`. A `500`, a `501` from a collector with no logs pipeline, or any other error status fails the batch on the first answer instead of sending it again, so a batch is no longer stored twice after a `500` that followed a partial write.
- 671014d: A `redactKeys` entry that starts with `context.`, `request.` or `error.` now prints a warning that it is a key name, not a path, and names the key to use. Before, an entry such as `'context.userId'` was accepted and masked nothing.

## 6.19.0

### Minor Changes

- 648969c: `aiMiddleware` also takes a function that returns the logger, such as `useLogger`. It runs at the start of each model call, so a model wrapped once at module level records every call on the request that made it. A logger passed directly works as before.
- 708c703: The Datadog adapter keeps each log under Datadog's 1 MB limit. Datadog accepts a larger log with a 2xx response and then truncates or drops it, so the loss was never reported. A log over the limit now loses its largest fields first, names them in `logixlysiaTrimmedFields`, has its message cut only when that is not enough, and is reported once through `onError`.
- 2b631c0: The OTLP adapter can gzip its requests. Pass `compression: 'gzip'`, or set `OTEL_EXPORTER_OTLP_LOGS_COMPRESSION` or `OTEL_EXPORTER_OTLP_COMPRESSION` to `gzip`, and each request body is compressed and sent with `Content-Encoding: gzip`. It works in a CommonJS bundle too. Any other `compression` option throws when the transport is created; any other value in a variable is ignored with a warning, as OpenTelemetry's configuration rules ask.
- 2cb8029: `createPostHogTransport` takes a `sessionIdField` option, as `createPostHogLogsTransport` does, with the same default `context.sessionId`. The value it resolves is sent as the event's `$session_id` property, so an event links to its PostHog session replay when the frontend's session id is merged into the request context.
- 45504a8: A handler that returns a server-sent events, NDJSON or AI SDK UI message stream `Response` is now logged when the stream ends, not when the headers go out. Its `durationMs` covers the whole stream, a stream that fails is logged as an error, context merged while it runs reaches the line, and `toUIMessageStreamResponse()` usage lands on the access line instead of a second `ai call finished` line. Only those responses are held, and never one with `content-encoding`; file, JSON, HTML and plain-text responses are logged as before. Dashboards that read `durationMs` as latency on such routes now see the stream's lifetime.

### Patch Changes

- 2103748: A `String` or `Number` object with its own `toString` or `valueOf`, such as a wrapper that masks a secret, is written the same way whether or not the record also carries an error. Before, next to an `Error` it was written as the value inside it.
- 7c69e8f: `autoRedact` masks a run of digits as a card number only when it has a major card network's prefix and length (Visa, Mastercard, American Express, Discover, UnionPay, JCB, Diners Club), and never inside a UUID. Before, about one numeric id or millisecond timestamp in ten, and about one UUID in eight thousand, passed the card check and was written as `[REDACTED]`.
- 271c3e4: Entries an HTTP adapter drops because its queue is full, while no request is in flight, now reach its `onError` when they are dropped, at most once every five seconds. During a `Retry-After` wait the report used to come only after the wait ended, up to an hour later.
- f5046b1: With `maxConcurrentRequests` above 1, a request that was already on the wire when a backend answered `429` with `Retry-After` no longer ends the wait when it succeeds. Only a request that started after the `Retry-After` arrived, such as a retry, a `flush()` or a `close()`, ends it early, so the adapters stay away for as long as the backend asked.
- 230a07c: An `HttpError` with status 204, 205 or 304 and a `code`, `why`, `fix` or `link` is sent as a 500, because those statuses cannot carry a body. Its JSON body now says `"status": 500` too, instead of the status the error was built with.
- e679864: A `runJob` or `log.fork` name is written as you gave it. It was put through URL parsing, so `nightly sync` was logged as `/nightly%20sync`, a `?` or `#` was encoded, and `..` segments were resolved away. The text line, the JSON line, a transport record's `request.url` and a tail-sampling `paths` rule now all see the name as given.
- 58540a1: A `context.userId` that `autoRedact` or `redactKeys` masked is no longer sent as the user. Sentry, Datadog and OTLP get no user attribute for it, and a PostHog event takes the path for events without a user instead of filing every masked request under one person called `[REDACTED]`. A masked session id is no longer sent to PostHog either.
- 7e59732: `log.mergeContext()` with `null`, `undefined` or another value that is not an object no longer throws and fails the request. It does nothing, as an empty object does.
- 0c8437e: When a process that ends on its own gives up on a backend that did not answer within the five seconds before exit, the adapters no longer start another request to it right after. A send the interval timer or a full batch had been waiting to start used to begin then and hold the process for the adapter's whole request `timeout`. What is left is reported through `onDropped` as `send-failed` when the process exits, or sent as usual if it keeps running.
- 0a05bfb: A request whose JSON body fails to parse no longer copies part of that body into the log. The parser's message quotes the text it choked on, and it reached the error line as the error's `cause`. For a request body that fails to parse, that cause is now logged by name only, unless `logErrorPayload` is on.
- 2cb8029: `createPostHogTransport` now gives each event a `uuid`, made once per record and sent again with it when a batch is retried or split after a `413`. PostHog de-duplicates on it, so a request PostHog stored but answered after the adapter's `timeout` no longer stores its events two or three times.
- 484232a: `redactKeys` fails loudly where it cannot work. An empty entry, as a trailing comma in an environment variable gives, now throws `invalid redactKeys config` at startup instead of a pino error, and a key with a quote or bracket in it no longer crashes the app. A `redactKeys` list without `autoRedact: true` masks nothing, as before, and now prints a warning once at startup.
- 1a802b5: With `issues: true`, the Sentry adapter now skips stack lines longer than 1024 characters and keeps the 50 innermost frames, the limits Sentry's own SDK uses. A server error whose message held a long line, such as a request body, used to block the event loop while its event was built: about 0.4 s for a 64 KB line. The full stack is still sent as `error.stack`.

## 6.18.0

### Minor Changes

- 4641840: Every HTTP adapter accepts `maxConcurrentRequests`, from 1 to 16, to keep that many requests in flight at once. A distant backend no longer caps delivery at one batch per round trip, so a burst that used to overflow the queue and drop entries as `queue-full` is delivered. The default stays `1`, which keeps entries in the order they were logged; above `1`, batches can arrive out of order.
- 4173c39: `aiMiddleware` now records the tools a model asked to call as `context.ai.toolCalls`, one name per tool call, in order across the request's calls, so a route that runs a tool loop shows which tools it used. Only names are recorded, never tool inputs or outputs; `ai.calls` already counts each step of the loop, and `mergeAIMetrics` accepts `toolCalls` too.
- cc0eca5: `defineErrors` takes a `link` option that gives every entry without its own `link` a docs URL: a string is used as it is, and a function `({ code, key }) => string` builds one per entry. An entry can also declare `meta`, a record your code reads from the factory or the error (`error.meta`), typed from the definition and never logged or sent to the client.
- e12d5b0: A script, cron job or worker that ends on its own no longer loses the entries its adapters still buffer. Each time the event loop empties, the adapters send what they hold, buffered or waiting to retry, and the process waits for them at most five seconds over at most three rounds. Those start over when the process keeps running after a round, but rounds run only within ten seconds of the first time the event loop empties after an adapter received an entry, and a backend that does not answer within a round's time ends this send for good. Nothing buffered is dropped while the process keeps running: if a `beforeExit` listener schedules more work, entries go out as usual. What is still held when the process exits, including through `process.exit()`, is reported through `onDropped` as `send-failed` and to the adapter's `onError`, or stderr without one. A process that ends through `process.exit()` or a signal still needs `flushLogixlysia` to send. No signal handler is installed.
- 8589241: Records from `createMemoryTransport` now have a `route` field: the route pattern Elysia matched, such as `/users/:id`, or `undefined` when no route matched. A test that checks grouping by endpoint no longer has to read `record.meta.request.route`.
- 8c320ff: `createSentryTransport({ issues: true })` also sends each server error to Sentry as an error event, so it opens an Issue with its stack trace and can trigger an issue alert, without a Sentry SDK. An event is sent for an `ERROR` record with an `error` field and a status of 500 or more, or no status; a 4xx never sends one. It is off by default.
- fbede9d: The user ID you merge with `log.mergeContext({ userId })` now reaches more backends under their own user attribute: the Sentry transport sends it as the `user.id` log attribute, the Datadog transport as `usr.id`, and the OTLP and HyperDX transports, with `semanticConventions: true`, as `user.id`. A number is sent as a string. `context.userId` is still sent as before, and a record that already has `user.id` (Sentry, OTLP) or `usr` (Datadog) keeps its own value. If you snapshot a Sentry or Datadog payload, it now has the extra key when a user ID is set.

### Patch Changes

- 30d8cd3: An adapter's error for a failed request now names the HTTP status only, as `[logixlysia] OTLP transport: HTTP 401`, and no longer copies the first 200 characters of the backend's response body. Some backends quote the request's credentials in that body, so the transport's own token could reach stderr or an error monitor. Set `LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS=1` to add the body back while you debug.
- b783328: `aiMiddleware(log, { prices })` now checks and reads the price table each time it is called, as the docs say. Before, a table object was checked the first time it was seen and its rates were kept, so a rate you later changed in the same object was ignored and a bad rate you added was never rejected.
- 32d3246: `createDatadogTransport` now throws when it is created if `site` (or `DD_SITE`) is not a bare Datadog site hostname such as `datadoghq.eu`. A URL like `https://datadoghq.eu`, the `app.datadoghq.eu` web host or a trailing slash used to be accepted and then failed every flush; the error now names the site it most likely meant.
- c24b54f: The log file sink now writes every line that arrived while the previous write was in progress together, splitting the writes only where `logRotation.maxSize` rotates the file and at 1 MiB per write. Before, only lines logged in the same tick were batched, so on a server each request's line became its own write, and on a slow disk the queue of pending writes grew for as long as requests came in. Line order and when each line's write resolves are unchanged.
- ea9b493: A `useLogger().fork()` that fails with no request in scope now prints one stderr line naming the label and the error's type, at most once every five seconds, instead of the raw error with its message and stack, which skipped redaction.
- 57210a2: With `useAsyncLocalStorage: true`, a handler that calls another app through `app.handle()` or `mount()` keeps its own `useLogger()` logger when the inner app runs the plugin inside `group()` or `guard()`. Before, the handler's next `useLogger()` line was lost. On Elysia 1.4, an inner app with `aot: false`, an inner handler that awaits, or an inner request that ends in an error still leaves the inner request's logger in place; the request-context page says so.
- ff67e57: When Loki stores most of a push and answers `400` for some of its lines (a line over `max_line_size`, or a timestamp too old or too new), the Loki transport now reports only those lines, as `onDropped({ count, reason: 'rejected' })` and an `onError` naming the count, and `flush()` resolves. Before, it reported the whole batch as `send-failed` and rejected `flush()`, though Loki had stored the rest. Loki's own message joins the `onError` only with `LOGIXLYSIA_DEBUG_TRANSPORT_ERRORS=1`, as for any other error body. Other `400` answers, such as label errors, still fail the batch. The count assumes Loki 2.9 or later.
- 5e862de: A `config` option set to `null` now counts as unset, as the docs say, so it no longer overrides a preset value. Before, `autoRedact: null` under the `prod` preset turned redaction off. `redactKeys`, `redactPatterns`, `timestamp`, `consoleFormat`, `fileFormat`, `customLogFormat`, `slowThreshold`, `verySlowThreshold`, `transports`, `flushTimeoutMs`, `waitUntil` and `enrichers` no longer throw on `null` at startup; they get their default. `requestId: null` still throws.
- dddce93: An error of your own, or from a library such as Mongoose or Sequelize, that is named `ValidationError` is now logged like any other error, with its message and stack. Before, it was logged as `Validation failed (request)` with neither. Elysia's own validation errors are still summarised on both Elysia lines, including one thrown by Elysia 2's `Validator` when your code calls it.
- 718e1c9: `createPostHogTransport` now sends a record with no user id as an anonymous event (`$process_person_profile: false`) when you have not set `distinctId`. Before, every such record was an identified event on one `logixlysia-server` person, which PostHog bills at up to four times the anonymous price. That person stops receiving new events, so your PostHog person counts and its profile change; records with a user id, and every record when you set `distinctId`, are sent as before.
- 80e3eea: With `autoRedact` on, which the `prod` preset sets, a request's URL, method and headers are redacted once per request instead of once per line, so a request that writes several lines spends less time logging. The output is unchanged.
- ed33572: With `autoRedact` on, each `redactKeys` entry is now normalised once instead of on every key the plugin checks. An app with ten `redactKeys` spent tens of microseconds per request rewriting the same names; the same keys are masked as before.
- 388c1b6: A line that tail sampling rescues now shows the context and data it was logged with. Before, it was merged with the request's context only when the request ended, so a rescued line showed later `mergeContext` fields and later edits to objects passed to the log call, and could read as a step the request had not reached yet.
- c68fd84: When a backend answers `429` or `503` with a `Retry-After` header, the HTTP adapters now stay away for that long. A `Retry-After` above 30 seconds no longer leads to retries of the same batch before then: the batch fails at once and is reported as `send-failed`. After a batch fails with `Retry-After`, neither the interval timer nor a `log()` that fills a batch starts a send until that time has passed (at most one hour); requests already in flight carry on. New entries wait, and those beyond `maxPendingBatches × maxBatchSize` are dropped and reported as `queue-full`. Only an explicit `flush()` or `close()` sends during the wait, and a delivered batch ends it.
- 3b2b7a3: Setting only `slowThreshold` above 1000, or only `verySlowThreshold` below 500, no longer prints a duration in green with the `⚡ slow` badge. The threshold you did not set now follows the one you set. Setting both still throws at startup when `slowThreshold` exceeds `verySlowThreshold`.
- 557ddbe: A logged value that cannot be serialized, such as an object whose `toJSON` or getter throws, is now replaced by `"[Unserializable]"` in its own place. Before, without `autoRedact`, it replaced the whole JSON console line, the whole `context` of a transport record, or dropped the text console line, and after `mergeContext` it did so for every later line of the request. A boxed BigInt, `Object(1n)`, is written as its decimal string like a BigInt. Values that serialize are written as before.

## 6.17.0

### Minor Changes

- e13b080: `aiMiddleware(log, { prices })` now adds `ai.costUsd` to the request's line: each model call is priced from your table (US dollars per million tokens, keyed by model id), with separate rates for prompt-cache reads and writes, and the request's calls are summed. A model missing from the table adds nothing, and `mergeAIMetrics` sums a `costUsd` you computed yourself.
- 173bc02: `autoRedact` now masks API keys with a well-known prefix and PEM private key blocks wherever it redacts a string: GitHub tokens (`ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`, `github_pat_`), npm tokens (`npm_`), Anthropic and OpenAI project keys (`sk-ant-`, `sk-proj-`), Stripe live keys (`sk_live_`, `rk_live_`), Slack tokens (`xoxa-`, `xoxb-`, `xoxp-`, and `xapp-` followed by a digit and `-`), AWS access key ids (`AKIA`, `ASIA`), and every block whose header line ends in `PRIVATE KEY-----`. A private key header with no end line masks the rest of the string. Keys and private key blocks are masked before `redactPatterns` run, so a pattern that matches a piece of a key cannot leave the rest of it in the log. An upstream error message that quotes the key it was given no longer puts that key in the logs. A `Bearer` or `Basic` credential that runs into a masked value, and a JWT whose signature starts with a key, are now masked whole.
- 43885f7: The ClickHouse transport takes `asyncInsert: true` to use ClickHouse's asynchronous inserts, so the server batches small inserts instead of writing one part per batch, which makes "too many parts" less likely when many instances send logs. It waits for the server to write the data, so failed inserts are still reported; `waitForAsyncInsert: false` answers as soon as the data is queued instead. `asyncInsert: false` sends `async_insert=0`; with the option unset nothing changes and the server's setting applies.
- b4db316: The Datadog adapter now tags logs from `DD_ENV`, `DD_VERSION` and `DD_TAGS`. An app with these variables set used to send no `ddtags` unless it passed the `tags` option; it now sends `env`, `version` and the `DD_TAGS` entries, and the `tags` option still wins per key.
- 2374f0e: The Datadog adapter now sends a record's `context.trace_id` and `context.span_id` as top-level `trace_id` and `span_id`, the OpenTelemetry names Datadog uses to link a log to its trace. Before, the ids stayed nested under `context`, where Datadog does not look. Ids that are not valid W3C trace or span ids are left out. A `trace_id` taken from the context replaces a top-level `trace_id` meta field, and a top-level `span_id` meta field is replaced by the context's span id or dropped when the context has none, so the two ids never come from different places. With the `traceparent` enricher alone the record has no span of its own, so only `trace_id` is sent.
- 0fc5838: `defineErrors(definitions, { prefix })` declares each error once: its status, message, `why`, `fix` and `link`. It returns one typed factory per entry that builds an `HttpError` with the code `prefix + key`, and `factory.is(error)` checks a caught error. `listErrors(catalog)` returns the codes and their client-facing fields as plain data, for a docs page. Both are exported from `logixlysia` and from the dependency-free `logixlysia/errors`.
- cab1ab5: `log.discard()`, also on `useLogger()`, drops the final line of the current request when its status is below 400, or the success line of a `runJob` run. Error lines and lines the handler already wrote are still logged. `RequestScopedLogger` gains the `discard` member, so a logger you build by hand for a test needs one too.
- 3c4bb1c: `log.fork(label, fn)` runs background work from a handler as a job whose lines carry `parentRequestId`, or the parent's method and path when request ids are off. Its promise never rejects, and `waitUntil` is called as soon as the fork starts, so serverless platforms keep the function alive until the fork's logs are sent. `RequestScopedLogger` gains the `fork` member, so a logger you build by hand for a test needs one too.
- de55271: The OTLP and HyperDX transports take `semanticConventions: true` to also send OpenTelemetry semantic-convention attributes, such as `http.request.method`, `url.path`, `http.response.status_code`, `exception.type` and `gen_ai.usage.input_tokens`, next to the usual ones, so a backend's HTTP, error and LLM views fill in. Nothing is renamed, and without the option the records are sent exactly as before.
- 681bbab: `logixlysia/posthog` now exports `createPostHogLogsTransport`, which sends logs to PostHog Logs over OTLP (`{host}/i/v1/logs`) instead of capturing them as events. A log carrying `context.userId` is linked to that PostHog person and one carrying `context.sessionId` to its session replay; `distinctIdField` and `sessionIdField` choose other fields. Its `service.name` comes from `serviceName`, then `resourceAttributes['service.name']`, then `OTEL_SERVICE_NAME`, as in the other OTLP transports. `createPostHogTransport` is unchanged.
- c76e659: A line replayed by tail sampling, and a record sent through `withRedaction`, used to be stamped with the moment it was written, which collapsed a failing request's trail onto its last instant. They now carry the time they were logged on the console, in the file and in every adapter. Custom transports receive that time as an optional fourth argument, `{ time }`. A record captured by `createMemoryTransport` carries it as `timestamp`.
- 43fd4bf: Transport records, JSON console lines and JSON file lines now carry `request.route`, the route pattern Elysia matched (for example `/users/:id`), so a log backend can group requests by endpoint instead of by URL. The pattern holds no parameter values and no query string. A request that matched no route, such as a 404, a request an `onRequest` hook answers itself, a `runJob` or `log.fork()` line and a WebSocket socket line have no `route`. On Elysia 2, Elysia reports a route only for a path with a parameter or a wildcard, so a static route and a WebSocket upgrade have no `route` there. `redactPatterns` and the `autoRedact` value patterns run on the pattern as they do on the URL. Text lines are unchanged. If your tests compare a record's whole `request` object, or snapshot `meta` or a JSON line, they now see the extra `route` key. With `semanticConventions: true`, the OTLP and HyperDX transports also send it as `http.route`.
- 56cdd40: The startup banner is now off by default when `consoleFormat` is `'json'`, `useTransportsOnly` is `true` or `disableInternalLogger` is `true`, as it already was under `preset: 'json'` and `preset: 'prod'`. Before, these settings still printed the startup message to stdout, by default 8 lines of box-drawn text, when the server started, which a log shipper reading one JSON object per line could not parse. Set `showStartupMessage: true` to keep the banner with any of them.
- 7b38aec: `traceparentEnricher()` now writes the span id from the `traceparent` header as `parent_span_id` instead of `span_id`, because that span belongs to the caller, not to the request. OTLP and HyperDX records from it carry `traceId` and no `spanId`, and a query or dashboard that read `context.span_id` from this enricher must read `context.parent_span_id`. `logixlysia/otel` is unchanged and still writes the active span's `span_id`.
- 155f3be: With `requestId` on, the `WebSocket opened`, `WebSocket message` and `WebSocket closed` lines carried only `wsId`, so nothing tied a connection to the upgrade request that opened it. Each lifecycle line now carries the upgrade request's `requestId` as well.

### Patch Changes

- f1c6c0f: Each request's access line now reads the request context once. Before, it copied the context twice and rebuilt every nested object in it, eight levels deep, so an app that merges a large object such as a cart paid tens of microseconds per request. The line's content is unchanged.
- 7360321: `aiMiddleware` now counts a call whose finish reason is `interrupted`, which the AI SDK reports when a provider stream ends without a completion signal, in `ai.errors`. Such a cut-off call used to be recorded as a success.
- b9444cd: An `autoRedact` or `useAsyncLocalStorage` that is not a boolean, an `onError` that is not a function and a `logFilePath` that is not a string are now rejected when the plugin is created, with an error that names the option. Before, `autoRedact: 'true'`, as read from an environment variable, started the app with redaction off and logged secrets in clear text; such an app now fails to start until the value is a boolean.
- d54cd8a: With `autoRedact` on, keys named `signature` or ending in `signature` (such as `X-Amz-Signature` and `X-Goog-Signature`), `sig`, and the session cookie names `sessionid`, `jsessionid` and `phpsessid` are now masked, so a presigned or SAS URL no longer reaches the log with its signature. In a logged string that holds a `?`, for example an upstream error message that quotes the URL it fetched, the value of each `name=` pair after `?`, `&` or `;` is now masked when the name is sensitive, by the same names and `redactKeys` as the request URL. This includes a URL nested in another parameter's value, as in `/login?next=/cb?token=abc`.
- f8a017a: More options are now checked when the plugin is created, with an error that names the option: the boolean switches (`logQueryParams`, `disableInternalLogger`, `disableFileLogging`, `disableWebSocketLogging`, `useTransportsOnly`, `showContextTree`, `showStartupMessage`, `useColors`, `logErrorPayload`, `ip`), `service`, `startupMessageFormat`, `requestId` and its `enabled`, `contextDepth` (a non-negative integer or `Infinity`), and `logFileMode` and `logDirMode` (an integer up to `0o7777`, or a string of octal digits such as `'0640'`, read as octal). Before, a string read from an environment variable was taken three different ways: `logQueryParams: 'false'` logged query strings, secrets included; `disableInternalLogger: 'true'` was ignored; and `service: 123` and `requestId: null` threw an error that named no option. A `null` option still means the default, except `requestId: null`. The context tree now writes an object that contains itself as `[Circular]`, so a large `contextDepth` with such a context no longer loses the request's line. Of the values that match the TypeScript types, the only ones that worked before and now throw are a `logFileMode` or `logDirMode` above `0o7777` and a negative or non-integer `contextDepth`, `NaN` included.
- 6205dad: `new HttpError(status, ...)` now stores 500 when `status` is not an integer from 200 to 599, so the error's `status`, its `toJSON()`, the response, the log line and your `onError` all see 500. Before, a bare error such as `new HttpError(700, 'boom')` could not become a response: `app.handle` rejected with a `RangeError`, and a running server answered with Bun's HTML error page outside production. A non-integer such as `404.2` now becomes 500 where Bun used to truncate it, and a bare 101 no longer answers Switching Protocols. An error with `code`, `why`, `fix` or `link` already answered 500 for these statuses; its `status` and JSON body's `status` now say 500 too.
- b7749e3: Console text lines and text file lines now write the Unicode line and paragraph separators, the bidirectional controls, the zero-width space, the word joiner and the byte order mark as visible `\uXXXX` escapes. Before, text from a request could use them to make one line look like two in some viewers, or to change how the rest of a line reads in a terminal. A line cut at the length limit no longer ends in half of a surrogate pair.
  
  JSON lines (`consoleFormat: 'json'` and `fileFormat: 'json'`) now write the line and paragraph separators as `\u2028` and `\u2029`. JSON allows them raw inside a string, so the lines were valid, but a reader that splits on Unicode line boundaries cut such a record in two. The escaped form parses to the same value.
- a6e9c51: The OTLP and HyperDX adapters accept an endpoint that already ends in `/v1/logs`. Before, such a URL was sent to `/v1/logs/v1/logs`, the backend answered 404 and every batch was lost. `OTEL_EXPORTER_OTLP_ENDPOINT` and `HYPERDX_OTLP_ENDPOINT` follow the same rule.
- ce95d25: In text that holds an API key or a private key block, `autoRedact` also matches each of the `redactPatterns` on the text as it was logged, so a pattern that covers a key and the text beside it, such as an AWS access key id and its secret, masks all of it. A private key block ends only on an end line that ends in `PRIVATE KEY-----`, so an end line with another label no longer cuts the block short.
- 4f48efd: A Loki label name that Loki rejects, such as `app-name` or `k8s.namespace`, now throws when `createLokiTransport` is called. Before, the transport was created and every push failed with a 400 that Loki does not let a client retry. Every HTTP adapter, and `createHttpTransport`, now also throws at creation when a header name is invalid or a header value holds a line break, a NUL or a character above U+00FF, such as an API key with a newline in the middle from a bad paste. Before, every batch failed with `request failed (TypeError)`, which looked like a network error. The message names the header and never includes its value. Leading and trailing whitespace, a trailing newline included, is still trimmed by `fetch` and still accepted.
- 03183a0: A rotated log file is now compressed as a stream. Before, `logRotation: { compress: true }` read the whole rotated file into memory and compressed it in one piece, so a process grew by about the size of its log at every rotation: a 282 MB file took resident memory from 33 MB to 243 MB. The same file now peaks near 55 MB. A compression that fails part-way no longer leaves a truncated archive beside the original.
- a8a0fc8: Lines written right after a rotation no longer wait for the rotated file to be compressed (`compress: true`) or for old files to be removed (`maxFiles`, with or without compression). The rename happens before the next line as before, and compression and cleanup now run in the background, one rotation at a time per log file. A rotation waits only while the previous rotation's compression and cleanup are still running, so rotated files do not pile up when writes outpace it. Flushing and closing the logger wait for that work. A write promise now resolves once its line is written to the file, which can be before the previous file's `.gz` exists. A `.gz` archive now keeps the modification time of the file it was made from, so `maxFiles` ranks and ages archives by their last line rather than by when compression finished. An `onRotationError` that throws no longer stops later archives; the error is printed to the console instead.
- bfd596a: Text log lines are built faster. Each message, path and context field was escaped one character at a time even when it held nothing to escape, and a long message was read to its end before being cut to the length limit. Clean text now passes after one check, and escaping stops at the limit, so a 1 MB message no longer costs tens of milliseconds per line. The output is unchanged.
- 28335e8: A send that failed at the network level passed the runtime's raw `fetch` error to `onError` and stderr, and under Bun that error carries the full endpoint URL, so an API key in its query string was printed. Such a failure is now reported as `[logixlysia] <adapter> transport: request failed (<code>)`, for example `ECONNREFUSED`, and the error carries no URL.
- 535504f: The Sentry adapter now sends `span_id` when the record carries a valid `context.span_id` together with a valid `context.trace_id`, so a log links to the span that was active and not only to its trace. A `context.trace_id` of all zeros, which is not a valid trace id, is no longer sent; the log gets a generated one instead. Whole numbers beyond 2^53 are now sent as `double` attributes rather than `integer`, as the OTLP adapter already does.
- 3af2648: An error in a route of a second or later module that mounts its own plugin instance is now logged once. Before, a compiled app (the default, `aot: true`) built from sibling modules, each with `.use(logixlysia(...))`, got two lines for such an error: the real one, and an access line with an empty message from the first module's instance, which also went to the first module's transports. When the later module's filter or sampling leaves such an error out, the first module's instance no longer writes a line for it either. An error thrown before the handler, such as a body that fails to parse or a failing `derive` registered ahead of the plugin, is logged once too. One case still gets both lines, as before: an error that an `onError` registered before the later module's plugin answers.
- 3c646bf: An adapter that got `413 Payload Too Large` dropped the whole batch and reported every record as `send-failed`. It now sends the two halves of the batch separately, splitting again as needed, so only a record too large by itself is dropped: reported to `onDropped` as `rejected`, or as `send-failed` when it was the only record in the batch.
- 8f91949: A handler that throws a `Response`, such as `throw new Response('Forbidden', { status: 403 })`, used to be logged as an error, with the message `Non-Error object` and a bogus `error` payload for transports. It is now logged like a returned response: the response's status and level, and no `error`.
- 68dda04: A `timestamp` that is not an object, or a `timestamp.translateTime` that is not a string, is now rejected when the plugin is created, with an error that names the option. Before, `timestamp: 'yes'`, `5` or `null` was ignored without a word and printed the full ISO time, and `timestamp: { translateTime: true }` dropped every request line and printed "failed to build a log record" to stderr instead.
- 545d66a: A path glob that ends in `/**` now also matches the path before it, so `/assets/**` covers `/assets` as well as everything under it. An `exclude` or `accessLine.exclude` such as `['/assets/**']` now also hides `/assets`, and an `include` or `sampling.tail.paths` such as `['/api/**']` now also covers `/api`. Before, the base path itself fell outside the glob.
- 783a3ab: The HTTP line for a WebSocket upgrade that succeeds now logs status `101`, the status the client got. Before, it logged `200`, so upgrades were counted as ordinary successful requests. A refused upgrade keeps its `400`, and other requests are unchanged.
- c4f4478: `withRedaction` without an `onError` option no longer loses failures silently. A model that fails to load, a model call that rejects, a wrapped transport whose `log()` fails and a record dropped because the queue is full are each written to stderr as one line, and each kind of failure has its own five-second window, so a frequent failure does not hide a different one. A failed load says that the model is not retried and that every record is dropped, or forwarded unredacted with `onFailure: 'forward'`, for the life of that transport. The line for a full queue gives the queue size. The other lines name the error's class, and its code when that is a short identifier such as `ENOENT`, but never its message, stack or other fields, because an error from the model or the wrapped transport can hold the unredacted record. `onError` receives the full error as before.
- 111eb34: `withRedaction` now redacts strings inside a `Map`, a `Set`, a class instance and the result of a `toJSON` method. Before, those were handed to the wrapped transport untouched, and the built-in adapters serialized their contents, so PII inside them was sent unredacted even though the same text in a plain field was masked. Such values now reach the wrapped transport as the plain object or array they serialize to, and a `String`, `Number` or `Boolean` object as its primitive. A value that cannot be read, such as a throwing getter, becomes `'[Unserializable]'` and the rest of the record is still redacted. Object and `Map` keys are not redacted, and a `Date` and binary data (`Buffer`, typed arrays) are passed through unredacted as before.

## 6.16.0

### Minor Changes

- cb05411: The Datadog and Loki adapters now use the plugin's `service` option as the service name when their own `service` / `serviceName` option and environment variables are not set. Before, they fell back to `logixlysia` and the name had to be repeated per adapter. If you rely on the `logixlysia` default while setting `service` on the plugin, set the adapter's option to keep it.
- f12d611: New `deploymentEnricher()` in `logixlysia/enrichers`. It adds a `deployment` object with `environment`, `version`, `commit` and `region` to every request's context, read once at startup from its options or from `NODE_ENV`, `APP_VERSION`, the commit variables of GitHub Actions, Vercel and Cloudflare Pages, and the region variables of Vercel, AWS and Fly.
- b27229d: The Loki adapter sends a `password` set without a `username` as `Authorization: Bearer <password>`, for a Loki behind a token gateway; before, it sent no credentials. A `url` that already ends in `/loki/api/v1/push` is used as it is instead of getting the path appended a second time.
- a66feb5: The OTLP adapter reads `OTEL_RESOURCE_ATTRIBUTES` and puts its attributes on the resource of every batch, so logs can carry the deployment attributes the service's traces get from the same variable. The `resourceAttributes` option wins for a key set in both, and a `service.name` in the variable is used only when `OTEL_SERVICE_NAME` and `serviceName` are unset.
- 4b6b7f5: A `sampling.tail.keep` predicate now receives the request's `method` (`JOB` for a job run with `runJob`), so it can rescue every write on a path whose reads are sampled. `RequestOutcome.method` is optional in the type, so an outcome built by hand stays valid. The docs now say that the `context` handed to `keep` is copied one level deep.
- 2c723bd: Add `config.waitUntil`. On a serverless platform, pass its `waitUntil` function, and after each request's and each `runJob` job's final line the plugin hands it a flush of every transport and the file sink, bounded by `flushTimeoutMs`, so the function stays alive until those lines are delivered. Unset, nothing changes.

### Patch Changes

- ff9e05d: An enricher that returns a promise is now reported through `onError` as a failed enricher, and a rejection of that promise is caught. Before, its fields were silently missing from every line and a rejection surfaced as an unhandled rejection. Enrichers remain synchronous.
- 822870b: An adapter endpoint URL with a user name and password, such as `https://user:token@host`, now sends them as a Basic `Authorization` header and leaves them out of the request URL. On Node every batch to such a URL used to fail, with the password in the error message. An `Authorization` header the adapter already sends, such as Loki's from `LOKI_USERNAME` and `LOKI_PASSWORD`, still wins.
- 1778e1c: An `enrichers` value that is not an array, an entry that is neither a function nor an object with function-valued `request` and `response` properties when provided, and a `requestId.generator` that is not a function now throw when the plugin is created. A `null` entry used to crash with a bare `TypeError`, other bad entries were skipped without a word, and a bad generator was reported on every request.
- e9eed88: The file sink now keeps writing until a whole batch is in the log file, and reports the write as failed when the file accepts no more bytes. Before, a write that stored only part of a batch, as a filling disk can, left a cut line in the file and was reported as a success.
- 01ed079: A request that throws, throws an `HttpError` or fails validation is now logged when the plugin is mounted inside `group()` or `guard()`. Before, on a compiled app (the default), such a request wrote no line at all, and lines its handler had logged before throwing could be lost with it. In that layout, when an error hook registered after the plugin awaits before answering with another status, the line carries the status known when it was written.
- 4cd2a12: The OTLP adapter now treats header names as case-insensitive when it merges the `headers` option over `OTEL_EXPORTER_OTLP_HEADERS` and over its default `Content-Type`. Before, `Authorization` in the environment and `authorization` in code were both sent, joined into one header value.
- 53174e0: The `serviceName` option of the OTLP and HyperDX adapters now names the service even when `resourceAttributes` also has a `service.name` key. That key is used only when `serviceName` is unset, and it still wins over the environment variables.
- 4c5eb8d: `resolveOptions({ preset })` now returns a config object of its own. Before, a call without `config` returned the preset's shared defaults, so changing the result changed the preset for every logger created afterwards, including `autoRedact` under `prod`.
- f604dc0: The README's configuration example no longer sets `ip: true`: on its own the option does nothing, it only makes the `{ip}` placeholder of `customLogFormat` print the client IP.
- 9a79eae: A `redactKeys` that is not an array of strings and a `customLogFormat` that is not a string are now rejected when the plugin is created, with an error that names the option. Before, `redactKeys: 'name'` started normally and then every log line failed to format and was lost, and the other cases threw a `TypeError` that named no option.
- 25cf326: With `autoRedact`, a relative URL in a `Location`, `Content-Location` or `Referer` header now has the values of its sensitive query parameters masked, as an absolute URL does. Before, `Location: /callback?token=...` was masked only when the value itself matched a pattern.
- 3bf2e7c: A job run with `runJob` that throws now hands the thrown value to `sampling.tail.keep` as `error`, as a failed request does. Before, `keep` saw no error for a failed job, so a predicate that rescues by error type dropped the job's lines.
- a8c6d36: The Sentry adapter's `environment` and `release` options are no longer replaced by a `sentry.environment` or `sentry.release` key in `tags` or in a record's data. The Loki adapter now uses `labels.service_name` when `serviceName` is not set, ahead of `LOKI_SERVICE_NAME`, `OTEL_SERVICE_NAME` and the default; before, it was discarded.
- 8881d1c: A `transports` value that is not an array, or an entry without a `log` function, is now rejected when the plugin is created, with an error that names the entry. Before, the app started and every log call failed with `transport.log is not a function`.
- d604fd2: `withRedaction` now runs at most 8 model calls at once for one record. Before, a record with thousands of strings, such as a logged request body with a long array, started one concurrent call per string.
- 9e7be31: `withRedaction` now walks 8 nested levels of a record by default instead of 4. At 4, the innermost cause of an error with three causes, which is the depth the plugin logs, and context nested four levels deep were delivered without passing through the model. Set `maxDepth` to keep a shallower walk.
- 57fc4e8: `withRedaction` now flushes the transport it wraps as soon as its own queue has drained, instead of first waiting for that transport's deliveries. Before, `flush()` waited for a batching transport's timer, and never returned for a transport that sends only when flushed. A `close()` that passes its deadline now reports the records it gave up on once, and no longer runs the model for them.

## 6.15.0

### Minor Changes

- e4ff9a9: `aiMiddleware` records `cacheReadTokens` and `cacheWriteTokens` when the provider reports input tokens read from or written to its prompt cache. Both fields are part of `inputTokens`, not extra tokens on top of it. They add up across the calls of a request, `mergeAIMetrics` accepts them, and a provider that reports none leaves the line as it was.
- ae54eb6: `createAxiomTransport()` accepts `edge` and `edgeUrl`, and reads `AXIOM_EDGE` and `AXIOM_EDGE_URL`, to ingest through an Axiom edge deployment at `/v1/ingest/{dataset}`. Before, the adapter always used the legacy path `/v1/datasets/{dataset}/ingest`, which Axiom documents as ingesting into US East 1. The order is `edgeUrl`, then `edge`, then `baseUrl`. Passing any of the three as an option turns off all three endpoint variables (`AXIOM_EDGE_URL`, `AXIOM_EDGE`, `AXIOM_URL`), so a `baseUrl` written in code is never overruled by the shell. An `edge` value that is not a plain domain, with an optional port, throws at creation; pass a full URL as `edgeUrl` instead.
- 8406e66: The built-in log file could only hold the text line, so a log shipper that tails it or a tool that reads logs had to parse a custom layout, and redirecting the JSON console to a file loses rotation. The new `fileFormat: 'json'` option writes the JSON console line to the file, one object per line, with the same keys, order and redaction. Rotation, retention and file modes are unchanged. The default stays `'text'` and no preset changes it.
- be8daf5: `flushLogixlysia(options, { close: true, timeoutMs })` now waits at most `timeoutMs` for the flush and the close together, then resolves and reports the deadline through `onError` with `sink: 'shutdown'`. Every adapter's `flush()` and `close()` accept `{ signal }`: when it aborts, `flush()` resolves and leaves the request in flight to finish, and `close()` aborts the request, ends a wait before a retry, drops what is still buffered, reports all of it in one `onDropped({ count, reason: 'closed' })` and rejects. `withRedaction` passes the signal on to the transport it wraps.
  
  Without opting in, a send that nobody awaits, such as one started by a full batch or by the interval timer, no longer holds the process open while it waits to retry, and the stop hook's `flushTimeoutMs` now reaches the transports, so the retries it started stop holding the process once it stops waiting.
  
  `flushLogixlysia(options)` without `timeoutMs` waits as long as delivery takes, as before, and calls each transport's `flush()` and `close()` with no argument.
- 4ced623: `logixlysia/otel` now adds the active span's trace flags to the request context: `trace_flags`, the flags byte as two hex digits, and `trace_sampled`, next to `trace_id` and `span_id`. These are the fields `traceparentEnricher()` already adds. Before, `otelEnricher()` and `injectTraceContext` left them out, so an OTLP or HyperDX record for a span the SDK started never carried the native `flags` field.
- 587bc5b: The configured `service` name reached the text line and the JSON console line, but not the record handed to transports, so a record shipped through `logixlysia/http`, a custom transport or `createMemoryTransport()` could not say which app wrote it. Every record a transport receives now carries `service` in its `meta` when `service` is set, and it wins over a `service` key in the logged data. An adapter's own service option, such as Datadog's `service` or the OTLP `serviceName`, still names the service in that backend.
- 4bcd818: The OTLP, HyperDX and Axiom adapters no longer count records as delivered when the backend answers with success but reports that it rejected some of them (an OTLP `partialSuccess`, or Axiom's `failed` count). `onDropped` now receives `{ count, reason: 'rejected' }` for those records, and the backend's explanation goes to `onError`. The batch is not retried and `flush()` still resolves.
  
  `createHttpTransport` takes a new optional `rejected` function for other backends. It receives the parsed JSON body of a successful response and returns `{ count, detail? }` for the entries the backend did not store.
- 66b0340: `runJob(name, fn, { successLine: false })` writes no final line for a job that returns, so a job that runs often can report failures only. A job that throws still gets its error line, and lines the job logs itself are written as before. The option's type is exported as `RunJobOptions`.
- 5e225cd: With `sampling.tail.status` set, a request that ended in an error logged at `ERROR` now counts as a `500` for that comparison when the client got a status below `400`. A generator or SSE response that failed after a `2xx` status and its first chunk went out, or an error an `onError` hook answered with a redirect, keeps its sampled-away lines under a threshold of `500` or less. `tail.keep` receives a new `error` field with the value that was thrown, except for a thrown `status()` result, which is a response. Which lines are kept does not change for a request whose client got `400` or more, or for a thrown `status()` result.
- 6a9bfb3: Add `logixlysia/testing`, with `createMemoryTransport` for asserting on logs in tests. It keeps the last `maxRecords` records (default 1000) as plain snapshots with `level`, `message`, `method`, `path`, `status`, `durationMs`, `requestId`, the merged `context` and the serialized `error`, including the `code`, `why` and `fix` of an `HttpError`. Records carry the redaction `autoRedact` applied. Read them with `records`, `find`, `filter`, `last` and `clear`, or `await waitFor(predicate)`, which rejects after `timeoutMs` with the records it saw.

### Patch Changes

- 9f321ac: `mergeAIMetrics(log, …)` and `mergeAIMetrics(store.logger, request, …)` now add to the same totals within a request. Before, each form kept its own, and the later call replaced the earlier one's `ai` fields: 5 and 7 input tokens were logged as `inputTokens: 7` with `calls: 1`. `aiMiddleware(log)` records through the first form, so a handler that used it and also reported another SDK through `store.logger` logged too few tokens. Totals are kept per plugin instance: when an app forwards a request to another app that has its own `logixlysia()`, and both report through `store.logger`, the app that receives the request no longer has the forwarding app's usage added to its own.
- d0459c1: `createBetterStackTransport()` now accepts an ingesting host without a scheme in `BETTER_STACK_INGESTING_HOST` and in `endpoint`, and sends to it over `https`. Before, a bare host such as `s123456.eu-nbg-2.betterstackdata.com` made the adapter throw `invalid endpoint URL` at startup.
- 8961e08: When tail sampling buffers a record that carries a `durationOverride`, the buffered record now keeps that override, as the write path already did. The plugin's own replay never buffers such a record, so app logs are unchanged.
- 2b5af6f: Make `autoRedact` cheaper again on the per-request path. Text that cannot hold a secret (a method, a path segment, a request id) skips the secret rules, a host name is no longer run through the IPv4 pattern, and a request URL with a plain query is checked as text instead of parsed. The redacted output is the same. In a local run a request through the `prod` preset took about 12% less time with no query, and between 29% (Node) and 54% (Bun) less with one.
- ba66191: An app bundled to CommonJS, for example by esbuild with `--format=cjs` as AWS CDK's `NodejsFunction` does by default, crashed at import with `TypeError [ERR_INVALID_ARG_VALUE]` from `createRequire`. The package root has done this since 6.14.0 and `logixlysia/otel` since it was added. Such a bundle now imports, handles requests and writes console, file and `store.pino` lines, pretty printing included. Three things stay off in it: the colors of the plugin's own console lines (pretty `store.pino` lines keep theirs), gzip compression of rotated files (the rotated file is kept and the failure is reported as a rotation error) and the OpenTelemetry trace fields. The startup banner shows no version numbers there.
- 06416db: The README did not say that on Elysia `2.0.0-rc.5` and later a WebSocket route needs Bun 1.4.4 or newer. On an older Bun the upgrade request answers 500 and the socket never opens, with or without Logixlysia. The README's Elysia 2 passage now says so.
- 81336fb: An adapter endpoint that cannot be parsed and carries `user:password@` without a scheme, such as `//user:password@host/path`, is reported as `<redacted>@host/path`. Before, the credentials were masked only when the value started with a scheme, so the error printed them.
- a2d3d04: The error for an adapter endpoint URL that does not parse printed the URL's query string and fragment, so a key passed as `?api_key=…` reached stderr and any error reporter. The message now shows `?<redacted>` or `#<redacted>` in their place, and only the scheme when an `@` follows that `?` or `#`, since a password may itself contain one. A logged field named `__proto__` was dropped when an adapter flattened a record into attributes, and it is now kept as an ordinary field.
- fd4f7a5: An enricher that returned fields which threw while being read, such as a getter that fails, was not caught. It stopped the enrichers after it from running. In the request phase the error became the response body. In the response phase it was reported as a `format` error. Reading and merging the returned fields now sits inside the same guard as the enricher call, so the error goes to `onError` with sink `enricher`, the request goes on, and the next enricher still runs.
- 863219d: A log line written while `flushLogixlysia(options, { close: true })` was running could reopen the log file while its sink was still registered, and the close then stopped tracking that sink, so later closes by the plugin could no longer reach the reopened file descriptor. Such a line now keeps its sink registered, and the next close releases the descriptor.
- 7efde8f: An invalid glob in `logFilter.accessLine.include`, `logFilter.accessLine.exclude` or `sampling.tail.paths` stopped the app with a bare `Invalid glob pattern: …` error that named neither the package nor the option. Such a glob is now rejected when the options are resolved, with a message that names the option and the glob, the same way `logFilter.include` and `logFilter.exclude` already were: `logixlysia: invalid sampling config — tail.paths: '/a/**/**/x' — Invalid glob pattern: …`. The `tail.paths` globs are checked only when head sampling drops records (a `sampling.head` rate below 100), the only case in which they are compiled, so a config that started before still starts.
- 982ee30: With `aot: false`, a request that a `resolve`, `derive` or `onRequest` hook answered is logged with the status the client received and without an error. Before, the line's message was the source text of Elysia's `status` helper, and a `Response` returned from `onRequest` was logged as `ERROR` with status `200` whatever its own status was.
- ef4558c: With `logRotation.interval`, a write after the interval elapsed was appended before the file was archived, so the whole batch landed in the previous period. The interval is now checked before the write, and that batch starts the new file. An empty file whose interval has already elapsed is still not archived, and its period now starts at that first write instead of archiving the line on its own. Time-based `maxFiles` counts an uncompressed archive's age from its last write, so a file that sat idle for longer than `maxFiles` is deleted when `interval` rotates it; before, the write that triggered the rotation made it look new. `maxSize` rotation is unchanged.
- 384126e: With `consoleFormat: 'json'`, a `message` in the data passed to `store.logger.log` that is not a string replaced the line's `message`, so the line carried an object or a number there. The line's `message` is now always a string: the data's `message` when it is a string, and empty otherwise.
- 1f531a1: The built-in Loki transport now treats HTTP 260, Loki's default response when ingestion is blocked, as a failed push. It does not retry the batch and calls `onDropped` with the batch size and reason `send-failed`. Previously the batch counted as delivered even though Loki stored none of it.
- 70ac17e: `createMemoryTransport()` from `logixlysia/testing` now keeps the promise its type makes: `record.error.message` is always a string. An error whose message is an object or a number gets it as JSON text, an error without a message gets `''`, and an error logged as a plain string becomes `{ message }` instead of being dropped. `record.meta.error` is still exactly what the transport received.
- 065e732: With `pino.prettyPrint` on and no `pino.transport`, lines written through `store.pino` now show a `timestamp.translateTime` pattern the same way the text console line does. Before, `SSS` printed as letters, a pattern without a prefix was rendered in UTC, letters between tokens were replaced, and `UTC:standard` printed nonsense. Two tokens side by side, such as `mmmm`, are read as two tokens, and a pattern that is only a prefix (`SYS:`) leaves the time empty on both lines (the pino line shows `[]`). `standard` is accepted in any letter case (`SYS:STANDARD`) on both lines; on the pino line it keeps pino-pretty's own form, which ends with the zone offset. A `translateTime` set inside `pino.prettyPrint` is unchanged.
- 8d5268e: The README's testing example now lists every key of a memory record, including `meta` and `timestamp`, and the README says that on Elysia 2 `log` and `store` work at run time but are not yet part of a handler's context type. No code changed.
- c019a4f: A record keeps its own level, timestamp and request when the data passed to `store.logger.log` has keys of those names. Before, with `consoleFormat: 'json'`, `{ level: 'DEBUG', timestamp: 'x' }` in the data printed a line with that level and that timestamp, and a `request` key replaced the record's `{ method, url }` on the JSON line and in what every transport received. The library's values now win; other keys in the data are logged as before.
- c0e3cc8: With `requestId` on, the id the plugin read or generated can no longer be replaced through the request's context, so a request's log lines and its response header carry the same id. Before, `log.mergeContext({ requestId })` or an enricher returning that field replaced it for the rest of the request, and on an app built with `aot: false` the replaced value was written to the response header unchecked, so a value with a line break made the request throw. A merged `requestId` is now ignored; use another key, such as `upstreamRequestId`, for another service's id. A `requestId` passed to a single log call still labels that one line.
- 4bcd818: The adapters and `createHttpTransport` now retry a `408 Request Timeout` response like a `429`, with the usual backoff. Before, a 408 ended the send without another attempt.
- 6a516de: With the plugin mounted in more than one module, the routes of a later instance logged without the request id and without its enrichers' fields, sampled each line on its own instead of each request as a whole, and its tail rules could not rescue the handler's lines (the final line was still written). A later instance now opens its own request scope when its derive runs for a request, so its routes log like the first instance's routes. Instances in one request share one request id per header name, whatever the case of the name, so the response carries one id.
- 38cec54: The startup banner now shows its `logixlysia vX.Y.Z` row from an installed package. The row was only ever printed when running from the repository's source, because the version was looked up one directory too high from the built file. Under an adapter that gives start hooks no server, such as `@elysiajs/node`, the message no longer shows `http://localhost:3000` or the `PORT` variable's port, which could differ from the port the app listens on; it is printed without a URL instead.
- 2437a42: With `autoRedact` on and no `pino.redact` set, `store.pino` masked only the exact built-in key names and `redactKeys` entries, at the top level and one level down, so keys such as `accessToken`, `apiKey`, `x_api_key` and `Authorization`, or a nested `user.profile.password`, were written in clear text. The object passed as the first argument to a `store.pino` call, or to a call on a child logger, is now also masked by the same key rule as the plugin's own lines, at any depth, wherever it is plain data. What the walk does not look inside stays on pino's path redaction as before: class instances, errors, objects with a getter or a `toJSON`, an array passed as the first argument, top-level keys that have a pino serializer, child bindings, `pino.base` and `mixin` fields. Everything that was masked before is still masked, and a call with nothing to mask hands pino the same object.
- e082e24: The package's tests no longer depend on `FORCE_COLOR` or `NO_COLOR` being unset in the shell that runs them. Nothing changes for users of the package.
- e6a9be3: A transport you write yourself is now checked for a valid `minLevel` when the plugin is created. Before, only the built-in adapters and `createHttpTransport` checked it, so `{ log, minLevel: 'error' }` in `config.transports` was accepted and then received every level. A `minLevel` that is not `DEBUG`, `INFO`, `WARNING` or `ERROR` now throws `logixlysia: invalid output config`.
- a4e25ed: With `logErrorPayload: true`, a failed validation is now logged with the `Validation failed (…)` summary as its message, the same as with the option off. Before, on Elysia 1.4, the message was Elysia's own validation message, which by default is a JSON text that includes the value that failed (the request body for a `body` validation, but also the value of a failed `query`, `headers`, `params`, `cookie` or `response` validation), or a schema's custom `error` text, where `autoRedact` cannot mask a value by its key. The submitted value is now in `error.found` and the failures in `error.errors`, each with only its `path` and `message`, on the structured record (the JSON console line and what transports receive). With `autoRedact` on, keys such as `password` inside `found` are masked and every failure's `message` is replaced by `[REDACTED]`, because a validator's message can quote what was submitted; turn `autoRedact` off to read the messages. A failure's `path` and the summary message are logged on both settings and are not masked by key. An application error that only carries `code: 'VALIDATION'`, with no validation data, keeps its own message, `code` and `status`. If you read the JSON text out of the message, read these fields instead. `error.code` and `error.status` no longer appear on a validation error's object; for a request the plugin logs, the record's own `status` still does.
- 61cf037: The description of `withRedaction`'s `onError` option now says what it covers: load and redaction failures, a throw or rejection from the wrapped transport's `log()`, and a record dropped because the queue is full. A record logged after `close()` is reported through `onDropped` only, as before.
- ce27af3: A `wrapWs` hook that throws or rejects is now logged as an `ERROR` line with no status, whose message names the hook and the error (`WebSocket message hook failed: boom`) and which carries the error in its `error` field, instead of an `INFO` line with status 200 and no error. An `open` or `message` hook that returns a generator is logged when its iteration ends, with an `ERROR` line if it throws partway, and a generator Elysia never finishes gets no line. A `close` hook is logged when it returns or its promise settles and does not wait on a generator it returns. Only a plain generator is wrapped: a hand-written iterator, a generator from another realm and a generator that carries properties of its own are returned unchanged and logged when the hook returns. What a hook returns is sent as it is without `wrapWs`, and a hook's error still reaches Elysia's `onError`.

## 6.14.0

### Minor Changes

- 36b8d61: A handler that calls `log.info`, `log.warn`, `log.debug` or `log.error` now gets its access line as well. Before, the custom line replaced the access line, so the request's status and full duration were logged nowhere, and the text line printed `200` even when the handler went on to return a 404.
  
  The custom line is written before the response exists. It shows `-` where the status goes in the text and file formats, and has no `status` in the JSON line or in transport records. The access line follows with the real status, the full `durationMs`, the response-phase enricher fields and any AI usage merged during the request.
  
  A request that logs once now writes two lines instead of one. To add fields to the access line without a second line, use `log.mergeContext`. To drop the access line, set `logFilter.accessLine`.
- df74ccb: Make the console context tree easier to scan.
  
  - `contextDepth` now defaults to `2`, so a nested object prints its fields as `user.id  usr_123` rows in place of one JSON blob. Set `contextDepth: 1` to get the old output.
  - On a TTY, a context string longer than 200 characters is cut to 200 and ends in `… (<length> chars)`. Piped stdout, files and transports still get the whole string.
- 9f03ff3: The plugin now runs on the Elysia 2 prereleases (`2.0.0-beta.32` and later) as well as on Elysia 1.4, and the `elysia` peer range accepts both. On Elysia 2 it mounts with the scope 2.x names `plugin`, reads a handler's result from `responseValue`, recognises a `status()` result by its new shape, times an `sse()` body that Elysia hands over before its first read, keeps one instance's logger and pino out of a sibling instance's state, and gives the plugin instance a `store` so `plugin.store.pino` still works. A validation error's `failedPaths` stay JSON Pointers on both lines, and `logErrorPayload` logs the payload Elysia 2 no longer puts in the message. The types still describe Elysia 1.4.
- 75c305f: Each line in the `logFilePath` file now starts with a full ISO 8601 UTC timestamp and carries the response status, as the file logging docs describe. A line reads `2025-04-13T15:00:19.225Z INFO GET /api/users 200 123.45ms message {"context":"json"}`, where it was `INFO 123.45ms GET /api/users message`. A line you write with `log.info()` shows `-` for the status, and its context is written after the message. The layout of the file changed, so update any script that parses it.
- 94c74ce: The JSON console line now carries the `service` option as a `service` key, placed after `level`. Before, `service` only reached the text line's `[name]` prefix, so records from several services could not be told apart once they were collected in one place. A record without a configured service is unchanged.
- c57049a: `preset: 'prod'` and `preset: 'json'` now print one line of JSON per record, as the docs promised, instead of the text line with its fox emoji. Loki, Datadog and CloudWatch can parse the console output without extra config:
  
  ```
  {"timestamp":"2026-11-12T05:43:59.800Z","level":"INFO","message":"","request":{"method":"GET","url":"http://localhost/users/[REDACTED]"},"status":200,"durationMs":0.83,"context":{"requestId":"8623487f-c151-4ccb-ae83-3d708e541e39"}}
  ```
  
  The line is the record transports receive, with an ISO-8601 `timestamp`. Newlines in values are escaped, and `autoRedact` masks it as it masks the text line. A new option, `consoleFormat: 'text' | 'json'`, picks the console output and works without a preset.
  
  What changed for you: if you use `prod` or `json` and want the text line back, set `consoleFormat: 'text'`:
  
  ```ts
  logixlysia({ preset: 'prod', config: { consoleFormat: 'text' } })
  ```
  
  The default (no preset) and `preset: 'dev'` print exactly what they did before. Plain records also serialise faster for every adapter, since they skip the per-value replacer that BigInt, Error, Map, Set and cycles need.
- da54dc5: Print the log level as a word when console colors are off. With `useColors: false` or a stdout that is not a TTY, the `{icon}` token in the default line now reads `DEBUG`, `INFO`, `WARN` or `ERROR`, padded to five characters so the method column lines up, in place of the `🦊` emoji that looked the same for every level. A color terminal still shows the fox in a level-colored chip.
- 6392023: `logFilter` now takes `include` and `exclude` globs on the request pathname, so health checks, metrics and static assets can stay out of your logs, or only `/api/**` can be logged. A request that matches `exclude`, or misses a non-empty `include`, writes nothing: no access line, no `log.*` lines from its handler, no error line and no WebSocket lines for its path. `exclude` wins over `include`. The globs are the ones `sampling.tail.paths` already uses, they are compiled once at startup, and a value that is not an array of non-empty glob strings throws an error naming the key. An excluded request skips log assembly, redaction and enrichers, so it costs a fraction of a logged one.
- 573dc2d: Shorten the console line on a terminal and stop printing an error message twice.
  
  - When stdout is a TTY and you set neither `timestamp` nor `customLogFormat`, `{now}` prints local `HH:MM:ss.SSS` (`09:05:07.042`) in place of the full ISO date. Piped output, CI and Docker logs keep the ISO timestamp, and any `timestamp` or `customLogFormat` you set keeps working as before.
  - A failed request no longer repeats its message as an `error` row in the tree when the main line already ends with it. The row still appears when your format leaves out `{message}` or the logged message differs from the error's.

### Patch Changes

- b927e60: Show the `cause` chain of a logged error in the console. Each cause prints under the error as `Caused by: <name>: <message>`, up to three levels deep, with the same redaction as the error message. Transports already received the cause and are unchanged.
- 4e44611: Make `autoRedact` cheaper on every request. A request URL with no userinfo, query, fragment or escape is checked as text and parsed only when part of it would change, and the answer to whether a field name is sensitive is kept per name. The redacted output is the same. A request through the `prod` preset takes about a fifth less time.
- b9e6a69: Honor the `NO_COLOR` environment variable. When it is set to a non-empty value, the console line is printed without colors on an interactive terminal too, as it is with `useColors: false`, and the pino pretty stream stops colorizing.
- 25f3c9d: Importing the plugin no longer loads `chalk`. It loads when a text logger is created on a terminal, so a server without one, or one that logs JSON, never pays for it. Colors, and when they turn on, are unchanged. Measured on the built package after Elysia is loaded: 19.2 ms to 14.3 ms under Bun, 14.0 ms to 8.1 ms under Node. On Node before 22.12, which cannot `require` an ES module, terminal lines are no longer colored.
- 3f962fa: Import logixlysia faster and install a smaller package. `pino` and `pino-pretty` now load the first time something needs them, so a config without `config.pino` and without `store.pino` use never pays for them. `store.pino` and `createLogger` behave as before, and an app bundled with `bun build`, `bun build --compile`, esbuild or Vite still contains pino. The published files no longer embed inline sourcemaps, which cuts the packed tarball from about 233 kB to about 79 kB.
- c7ae0b3: Importing the plugin is cheaper. It no longer loads `node:http` for the status reason phrases, and it loads `node:zlib` only when a rotated log file is compressed. Measured on the built package after Elysia is loaded: 30.5 ms to 18.6 ms under Bun, 27.4 ms to 13.2 ms under Node.
- 5180e0c: `log` is now defined in handlers of an app that mounts logixlysia through a shared setup plugin (`new Elysia({ name: 'setup' }).use(logixlysia())`), at any depth. Before, TypeScript showed `log` but the handler threw `undefined is not an object` and the request answered 500. The same holds for `group` and `guard` routes, `onError` handlers and `ws.data.log` in WebSocket handlers. A module that mounts its own instance still gets that instance's `log`, and each request is still logged once.
- b10b6a3: The README quick start now shows logging from a handler with `({ log })` and the output it prints, and links the agent skill the repo ships.
- b765685: An AI stream that the client cancels after reading its finish chunk is recorded with its usage and finish reason, instead of leaving no trace. A cancel before the finish chunk still records nothing.
- 9552618: Redact a card number written one digit at a time, such as `4 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1`, and a card that follows another number, such as `id 12 4111 1111 1111 1111`. Both were left in the log before.
- b24497d: With `autoRedact` on, which `preset: 'prod'` turns on, each log line costs less CPU. Request headers are redacted only when the log format prints one (the `{ip}` token). The built-in patterns skip text that cannot contain a match. What gets redacted is unchanged.
- fb0d3c2: `useLogger()` now prints one warning to stderr the first time it falls back to a logger that writes nothing because the plugin was created without `useAsyncLocalStorage: true`. The warning names the option. It never prints in production (`NODE_ENV === 'production'`) or when any plugin has the option on. The fallback logger behaves as before.

## 6.13.0

### Minor Changes

- 2351f8f: `aiMiddleware(log)` records a model call that fails: `ai.errors` counts them, `finishReason` is `error`, and the model, provider and duration are kept, whether the call rejected, its stream failed mid-way, or it ended without a finish. The error still reaches the caller unchanged. A failure after the request's line was written logs `ai call failed` at `WARNING`.
- fcad3d8: The console tree shows where a server error was thrown: `error.at  src/routes/pay.ts:42:11`, the first stack frame outside `node_modules`. Transports are unchanged and still receive the full `stack`.
- 76aaa36: `logixlysia/errors` exports `HttpError` and `isHttpErrorPayload` with no dependencies, so shared code and browser bundles can throw the error and parse its `why`, `fix` and `link` from a response. The root still exports both.

### Patch Changes

- 5672108: `flush()` on an adapter waits for every entry queued before it was called, even when louder entries evicted quieter ones from a full queue while it was pending.
- d411642: A thrown or logged plain object is logged with its own fields and a `message`, instead of `[object Object]` and only its `code`, `why`, `fix`, `link` and `internal`. The console tree no longer prints `error  [object Object]` under a validation failure or a thrown string. A plain-object `cause` is normalized like the error itself, and the cause chain is cut at three levels.
- 775b66a: When an adapter's queue is full, a new entry that outranks the quietest waiting entry now takes the place of the oldest entry at that level, so an `ERROR` is not lost to a burst of `DEBUG` lines. `onDropped` still counts every dropped entry. `logixlysia/http` exports the `LogLevel` type.

## 6.12.0

### Minor Changes

- d0f3a8b: `logFilter.accessLine` hides the access line for paths matching `exclude` or not matching `include`, so health checks and metrics scrapes stop writing a line per probe. Responses at 400 or above, thrown errors and a handler's own log lines are never hidden.
- 666861e: Adapters and `withRedaction` accept an `onDropped` callback that reports how many records were lost and why, so you can keep a running count of dropped logs.
- bb7946c: `aiMiddleware(log)` from `logixlysia/ai` records AI SDK usage with one `wrapLanguageModel` line, streams included. A call that finishes after the request's line was written, as `toTextStreamResponse()` does, writes an `ai call finished` line, so its usage still reaches your sinks. `mergeAIMetrics` also accepts the handler's `log` directly: `mergeAIMetrics(log, metrics)`.
- ab89c27: Head sampling now rolls once per request, so a request's records are kept or dropped together. A sampled app keeps close to the configured share of requests, where an access line used to get a second chance after its custom log was dropped, so counts may fall.
- a850609: `mergeContext` and per-line context now merge nested plain objects, so `log.mergeContext({ user: { id } })` followed by `log.mergeContext({ user: { plan } })` keeps both keys. A nested overwrite that relied on replacing the whole object now keeps the old keys; send `null` or an array to replace (a typed field's type has to allow it). Arrays, dates and class instances still replace, and typed fields accept a partial nested object through the new `DeepPartial` type.
- 7425808: `log.error(err)` accepts whatever you caught, so `catch (err) { log.error(err) }` compiles and logs the error. A non-string is serialized like a thrown error, with its name, `HttpError` fields and cause, instead of a blank message. The line carries no status, since the handler may recover.
- 71b77c8: `logixlysia/http` exports `createHttpTransport`, so a backend without a built-in adapter gets the same batching, retries, bounded queue and `onDropped` by supplying a URL, headers and a request body.
- 64508cb: `redactPatterns` masks custom value shapes, such as a customer id, in log strings, URL path segments, query values and header values when `autoRedact` is on.
- 7abac9d: `plugin.runJob(name, fn)` runs a cron job, queue consumer or script outside a request and writes one final `JOB` line for it, with duration, outcome and accumulated context, through every sink. It returns `fn`'s value, logs a thrown error with status 500 and rethrows it, and makes `useLogger()` work inside `fn` without `useAsyncLocalStorage`.
- d0f3a8b: `sampling.tail.keep` takes a predicate that receives the finished request's `durationMs`, `pathname`, `status` and `context`, so tail sampling can rescue by anything the handler learned. A predicate that throws counts as no match and is reported through `onError` with `sink: 'sampling'`. `RequestOutcome` gains a required `context` field.
- 26ab23b: A transport can set `minLevel` to receive only records at that level or louder, so you can send errors to Sentry and everything to Axiom without a wrapper. Every adapter accepts the option, and `withRedaction` keeps it.

### Patch Changes

- 399797c: Error lines sent to transports now include `error.stack`, unless the error's own `status` is below 500.
- d0f3a8b: `FormattingConfig`, `OutputConfig`, `PinoConfig`, `PrettyPrintConfig`, `RedactionConfig` and `RequestTrackingConfig` can now be imported from `logixlysia`, so a wrapper around the config can name them.
- 7abac9d: WebSocket lifecycle lines are labelled `WS` as documented, not `GET`.

## 6.11.0

### Minor Changes

- 6a63c83: The error line now carries `error.cause` for an error thrown with `{ cause }`, normalized the same way as the error itself and cut at three levels. `HttpError` accepts `cause` in its init object; like `internal`, it is logged and never serialized into the response.
- 0d64086: The OTLP and HyperDX adapters now set the log record's native `traceId`, `spanId` and `flags` from `context.trace_id`, `context.span_id` and `context.trace_flags`, so backends join logs to their traces; the attributes are kept too. `logixlysia/otel` gains `otelEnricher()`, so active-span ids can be attached through `config.enrichers` instead of a hand-written `onRequest` hook.

### Patch Changes

- ffd2a30: An awaited adapter `flush()` or `close()` now keeps the retry backoff timer alive, so a process whose only pending work is that call no longer exits in the middle of a retry and loses the batch. A background retry still lets the process exit. An error response body is now read to 1 KB at most instead of in full.
- 98b7487: `mergeAIMetrics` now keeps a running total per request: token counts, `msToFinish` and `calls` are summed across calls, and `model`, `provider` and `finishReason` keep the last call's values. Before, each call replaced the previous one on the access line.
- 7f2ce8d: A tail-sampling glob with more than two single `*` wildcards in one path segment is now rejected at startup, and path rules skip pathnames longer than 2048 characters, so a crafted URL can no longer pin the event loop in the matcher. `userAgentEnricher` parses at most the first 512 characters of the header.
- cf52f7b: Transports now receive the request URL without its query string unless `logQueryParams` is `true`, the same rule the console and file sinks already follow. Before, query parameters such as OAuth codes and signed-URL tokens reached every adapter even with the option off.
- 2a4d281: With `aot: false`, an error that a later `onError` hook maps to another status (for example 418 with a body) now logs that status and level, the same as the `aot: true` path. Before, the line carried the thrown error's own status, usually 500.
- 0ad5167: `withRedaction` no longer waits for the wrapped transport to send its batch before redacting the next record, so wrapping a batching adapter no longer caps throughput at one batch per round trip and no longer drops records as "queue full" during a slow send. `flush()` and `close()` still wait for every delivery that was handed over.

## 6.10.7

### Patch Changes

- 79cba59: Relative and absolute spellings of the same `logFilePath` now share one file sink, so rotation by one can no longer strand the other. After a failed size rotation the sink waits for another `maxSize` of writes before trying again, instead of retrying and reporting the error on every batch.
- 8cbb7dc: Fixed a request whose URL cannot be parsed rendering differently on the console and in the log file. Both now show the same sanitized path.
- ae5a345: A `preset` value was lost when the same `config` key was set to `undefined`, for example `autoRedact: env.REDACT ? true : undefined` under `preset: 'prod'`; the preset value now stays. A `flushTimeoutMs` above 2147483647 made the shutdown flush give up after a millisecond; it is now rejected at startup.
- 6d15192: `autoRedact` now masks keys ending in `api-key`, `access-key`, `private-key` or `signing-key` under any prefix (such as `x-goog-api-key` or `stripeApiKey`) and keys containing `authorization` or `jwt`; a logged object or merged context with an own `__proto__` key keeps it as a key instead of re-parenting the copy.
- c67433f: Fixed an adapter waiting out a retry backoff, including a `Retry-After` delay of up to 30 seconds, keeping the process alive on its own. A pending retry no longer delays exit, matching the queue's flush timer.
- 6a242bc: A transport wrapped with `withRedaction` dropped the wrapped transport's `close`, so closing logixlysia left its sockets and timers open. The wrapper now exposes `close`, which drains the queued records, closes the wrapped transport and drops later records.

## 6.10.6

### Patch Changes

- 2df1822: `logger.pino` writes messages under pino's default `msg` and `err` keys again when `messageKey` or `errorKey` is not set, instead of an `"undefined"` key.

## 6.10.5

### Patch Changes

- eebf9a6: `withRedaction` now redacts a `DOMException`, such as the `TimeoutError` or `AbortError` that `AbortSignal.timeout()` and an aborted `fetch` reject with. Copying one threw `TypeError: Attempted to assign to readonly property.`, because its `name` and `message` are getter-only accessors on the prototype. The record was then dropped, or, with `onFailure: 'forward'`, shipped unredacted.
- eebf9a6: `createLogger` now applies `preset` and validates its options, as the plugin does. It ignored the preset, so `createLogger({ preset: 'prod' })` shipped records without `autoRedact`, and an unknown preset was accepted.
  
  A custom log that head sampling drops no longer takes the request's access line with it. The access line was suppressed as soon as the custom log passed `logFilter`, so with `sampling.head: { INFO: 0 }` a handler that called `log.info()` and returned a 503 logged nothing at all. A custom log now replaces the access line only when it is written, or when the tail verdict replays it.
- eebf9a6: The OTLP and HyperDX transports now send a whole number outside the safe-integer range as `doubleValue`. As `intValue` it became a string such as `"1e+21"` that the collector cannot parse as an int64, which failed the whole request.
- eebf9a6: Rotation retention now deletes only the log's own archives. A file counted as an archive of `app` whenever its name started with `app.` and ended in a rotation timestamp, so with `maxFiles` set, rotating `logs/app` deleted the archives of `logs/app.error` in the same directory, and user files such as `app.bak.<timestamp>`. The whole suffix after the log's name must now be the timestamp.

## 6.10.4

### Patch Changes

- 32fb541: Adapter `timeout` values above 2,147,483,647 ms (2^31 - 1) are now rejected at construction. Node clamps a longer timer to 1 ms, so such a timeout aborted every request on Node; Bun was unaffected. The Datadog transport doc now names the attributes the event reserves (`ddsource`, `message`, `service`, `status`, `timestamp`) and says that a numeric `meta.status` moves to `http.status_code`.
- d316f86: `NeuralRedactorSource`'s documentation now says that a loader which fails is not retried, and that every later record is then handled as a redaction failure. No behavior change.
- c159bc5: The access-log format tokens are defined in one list that both the matcher and the token table are derived from, so a token cannot be added to one without the other. The response headers handed to enrichers are merged only when a response-phase enricher is registered. No behavior change.
- 362e171: A failed log compression is reported once by the rotation manager, instead of being reported and then rethrown to a caller that swallowed it. No behavior change.
- 3df3990: The `requestId` and `generator` docs now state the validation rule (1-128 characters of `A-Z a-z 0-9 . _ -`) and the UUID fallback that applies when an inbound or generated ID fails it. `redactRequest`'s doc says the original request is returned when nothing needed redacting. `LogFields` is documented as the default field shape. No behavior change.

## 6.10.3

### Patch Changes

- 683dcb3: Response-phase enrichers now see every `set-cookie` the client gets. When a handler returns a `Response` with cookies and also sets one in `set.headers`, Elysia sends both, but enrichers saw only the `Response`'s cookies, and only the last one when there were several. `headers['set-cookie']` is now a string for one cookie and an array for several.

## 6.10.2

### Patch Changes

- 31c0e89: The adapter docs now say what `flushIntervalMs`, `maxBatchSize` and the OTLP adapter's `headers` actually do: a batch that is due while a request is in flight goes out as soon as that request returns, and the OTLP headers come from `OTEL_EXPORTER_OTLP_LOGS_HEADERS`, or from `OTEL_EXPORTER_OTLP_HEADERS` only when the first is unset. Internally, the adapters share one URL parser and no longer need comment-only `catch` blocks. No behavior change.
- d0d8fdf: `withRedaction`'s documentation now says which values it leaves alone: only strings inside plain objects, arrays and errors are redacted, down to `maxDepth` levels, and any other object, such as a `Date`, a `Map` or a class instance, is delivered as it is. No behavior change.
- 3fdd9df: Internal cleanup in the plugin core: comments that restated the code are gone, one helper now applies the level filter on every log path, and `requestId.header` is validated through the same normalisation the middleware applies. No behavior or API change.
- ef11dca: `HttpError`'s documentation now ships in the type declarations, so editors show it on hover. It had been attached to an internal constant instead of the class.
  
  `logixlysia/otel` no longer exports `__resetForTesting`. It reset an internal cache for the package's own tests, was marked `@internal`, and was never documented.
- 7a73191: Response-phase enrichers now see the headers the client actually got. When a handler returns a `Response` and also sets the same header in `set.headers`, Elysia sends the `Response`'s value, but enrichers were handed the `set.headers` one, so `sizeEnricher` could log a `responseBytes` the client never saw. The `Response`'s header now wins, and `set.headers` still fills in any header the `Response` does not carry.
- 09260a6: Internal cleanup in the redaction, file output and sampling modules: comments that restated the code are gone, and the ones that stay now match it (the file sink never promised an fsync, and the control-character check never matched tab or LF). No behavior change.

## 6.10.1

### Patch Changes

- 83932be: Adapters without an `onError` hook now report every dropped entry on stderr. Previously a drop count that fell inside the 5-second rate limit was discarded, so during an outage stderr showed one small count and then only the failures. An `Error`, `Map` or `Set` in a record's context now reaches the backend with its content (an error's name, message, cause and own fields, a map as an object, a set as an array) instead of as `{}`, and the console's `{context}` text shows the same.
- 559a88e: A handler that forwards its request to another app with its own plugin (`inner.handle(request)`) no longer loses the outer app's access line, and with several plugin instances each module's routes are logged through that module's own instance, with its own context and transports, again. Since 6.10.0 every line went through the first instance. Creating one instance and sharing it is still the recommended setup.
- 9ec1a3b: `autoRedact` no longer takes quadratic time on a long run of `eyJ` in a header, path or value (a 100 KB header cost about a second per log line), and a getter or Proxy trap that throws no longer drops the whole record: only that field becomes `"[Unserializable]"`, as it does without `autoRedact`. A getter defined on an error is now redacted like any other field.
- bceda8d: A streamed or SSE response is now logged when the client disconnects, even while the generator is waiting for its next value. Since 6.10.0 such a request got no line until that wait ended, which for an SSE loop could be never. A generator whose cleanup throws is logged as an error whether the body was cancelled before or after its first read.
- d7ed8be: A `requestId.header` that is not a valid HTTP header name now throws when the plugin is created. Before, it made every request fail with `Invalid header name`. The HTTP adapters now also reject a `retries`, `timeout`, `flushIntervalMs` or `maxPendingBatches` that is not a usable number when they are created. Before, `maxPendingBatches: NaN` buffered without bound while the backend was down, `0` dropped almost every entry, and a `NaN` timeout failed every request.

## 6.10.0

### Minor Changes

- 3423143: HTTP adapters no longer cap delivery at one 20-entry batch per round trip. Entries that arrive while a request is in flight wait and go out together in the next request, which starts as soon as the one in flight returns if a full batch (`maxBatchSize`) is waiting and on the `flushIntervalMs` timer otherwise, so light traffic is batched as before and a 50 ms backend now keeps up with thousands of records per second instead of dropping about half of them. Delivery order is unchanged. The new `maxEntriesPerRequest` option (default 500; 100 for Sentry) is the most entries one request carries; it applies to every request, so a `maxBatchSize` above it splits each batch. At most `maxPendingBatches × maxBatchSize` entries wait behind the request in flight, which carries up to `maxEntriesPerRequest` more, so an adapter holds at most 1,140 entries by default (740 for Sentry) where it held about 660; beyond that, entries are dropped, counted and reported once per request. Requests can carry more bytes than before, and vendor byte limits are not enforced. A failure of a request the queue started on its own goes to the adapter's `onError` (or rate-limited stderr), not to `config.onError`, because no `log()` call is awaiting it; a failure of the request started by a `log()` or `flush()` call is still rejected to that caller. `flush()` waits for the entries accepted before the call, not for the queue to go idle, and it resolves rather than rejects when those entries went out in a request the queue started on its own and that request failed, so `flushLogixlysia` no longer passes that failure to `config.onError`. `maxBatchSize` and `maxEntriesPerRequest` must be positive integers, and the adapter throws at construction otherwise; `maxBatchSize: 0` and `Infinity`, which used to mean one request per entry and timer-only batching, now throw too. The built-in HTTP adapters implement `close()`: it stops accepting entries, then flushes, so `flushLogixlysia(options, { close: true })` releases them. `close` is now a required member of the exported `AdapterTransport` type, so an object of your own typed as `AdapterTransport` needs one as well. A transport wrapped in `withRedaction` is not closed through the wrapper yet; it forwards `flush` only.

### Patch Changes

- 9ac4a0a: Compressed rotation archives are created with `logFileMode` (default `0o600`) instead of the process umask, so they are no more readable than the live log. An adapter's "invalid endpoint URL" error no longer echoes the credentials embedded in the URL, in its message or in its `cause`. File write and rotation failures reported on stderr (when `config.onError` is not set) are rate limited to one message every 5 seconds, like transport and formatting failures.
- ca5fe30: `autoRedact` no longer throws, and therefore no longer drops the record, when an error's `name` or `message` is an inherited accessor (a `DOMException`, an app error class with `get name()`); redacted errors keep `message`, `name` and `stack` non-enumerable, as native errors do. A value with a `toJSON` method (Bun's `CookieMap`, app classes) is redacted as what it serializes to; errors keep their class even when they define `toJSON`, so an `HttpError` stays an `HttpError`. The password of a URL, `Bearer` and `Basic` credentials in any string, sensitive query keys inside an absolute URL in a `referer`, `location` or `content-location` header, and a field named `cookies` are now masked. Redaction and log serialization stop at a depth of 64 with `"[Depth]"`, so a deeply nested client payload no longer costs quadratic time or overflows the stack. Rotation sizes, intervals and retention given with units are rejected when they are zero, as the numeric zero already was.
- 7b030bc: `LogFilter`, `LogixlysiaConfig`, `LogRotationConfig`, `SinkErrorContext` and `WebSocketLike` are exported from the package root as types, so a config object, a rotation config, an `onError` handler or a `wrapWs` hook can be typed without reaching into the package's internals. No runtime export changes.
- 665b71b: The access line is now written once per request, after Elysia has produced the final response, so it carries the status the client received for every exit: a `mapResponse` rewrite, an error mapped by an `onError` hook in either registration order, `set.status` followed by a thrown `Error`, a response returned from an `onRequest` hook, and an auth short-circuit. A generator (streaming) handler is logged when its body finishes, so `{duration}` covers the whole stream, and a throw inside the body produces an error line. A plain object with `code` and `response` keys is no longer mistaken for Elysia's `status()` result. A thrown 2xx or 3xx `status()` now logs at INFO, as an access line without its message, where it was an ERROR line carrying the message. With `useAsyncLocalStorage`, `useLogger()` works inside hooks registered after the plugin, inside a generator body, inside a handler that awaits `app.handle()` for another route, and in work that outlives the response; outside a request it is still a no-op. The `X-Request-Id` response header is set as soon as the request starts, so short-circuited responses carry it too. The request boundary is app-wide: once the plugin is mounted anywhere, every request of the application gets a line, including routes defined on parent apps (previously those were silently unlogged); mount the plugin once at the root. Apps running with `aot: false`, or mounting the plugin inside `group()` or `guard()`, keep the previous hook-based behaviour, including a second error line for an error thrown after the handler returned. Consequences for existing expectations: an error thrown after the handler returned, by an `afterHandle` hook or while Elysia builds the response, now produces one error line instead of a success line followed by an error line; when an app-wide `onError` registered before the plugin answers, the plugin never sees the thrown value, so the line is an access line at the level of the status sent, with an empty message and no error payload, where it was an error line carrying the thrown value; an error that a later `onError` maps to a 2xx or 3xx (a redirect to a login page, say) is logged as an error line carrying that status and the thrown message, where it was logged as ERROR 500 before; a custom log made from a hook registered after the plugin replaces the access line, as a custom log from the handler always did, where it was a second line before, and a custom log made from a later `onError` now comes before the error line instead of after it; and with two plugin instances in sibling modules, access lines now go through the first instance's sinks, while a custom log made through a later instance's `log` still reaches that instance's transports, without a request ID, and replaces the access line for that request (create the plugin once and share it).
- 0fb85de: `store.pino` is defined again. Since 6.7.0 the lazy pino Proxy was dropped by Elysia's `state()` because its target had no keys, so every handler that read `store.pino` threw. Assignments such as `store.pino.level = 'debug'` now reach pino. The plugin rejects at construction a `logFilter.level` that is not an array of `DEBUG`, `INFO`, `WARNING` or `ERROR`, `useTransportsOnly: true` without a transport, and a `flushTimeoutMs` that is not a finite number of milliseconds at or above 0; each of these used to turn logging off or misreport shutdown silently. `useTransportsOnly: true` with an empty `transports` list was previously accepted as an effectively disabled logger; use `disableInternalLogger` and `disableFileLogging` for that. `geoEnricher` ignores non-string fields in a Netlify `x-nf-geo` header instead of throwing. A `requestId.generator` that throws or returns an invalid id no longer produces an error line on every request; the plugin falls back to a generated UUID and reports the failure through `onError`, or on stderr at most once per interval when no hook is set.
- c7667f2: The HTTP adapters now take a JSON-safe copy of each record's `meta` at the moment it is logged. A later change to a logged object is no longer shipped, which also closes a redaction bypass under `autoRedact` (an adapter wrapped by `withRedaction` takes its copy when the wrapper hands the record over, after its own asynchronous redaction, so that window is unchanged). A value that cannot be serialized (a throwing `toJSON` or getter) is replaced by `"[Unserializable]"` for that field only, where it previously turned a whole Axiom, Better Stack or Datadog batch into that string or rejected a ClickHouse, HyperDX, OTLP, PostHog or Sentry batch. A BigInt anywhere in `meta` is shipped as its decimal string by every adapter, so a BigInt user id now resolves to PostHog's `distinct_id`, and `flattenMeta` no longer renders a nested BigInt or cycle as `[object Object]`.
- 3373fc1: `wrapWs` no longer discards what a hook returns. A returned string, object, `Buffer`, promise or generator reaches Elysia and is sent to the client exactly as without the wrapper; a hook that returned a value by accident (for example `(ws, m) => ws.send(m)`, whose result is Bun's numeric send status) now has that value sent too, as Elysia does for an unwrapped hook. An `async` hook that rejects is handled by Elysia's error path instead of becoming an unhandled rejection, and its lifecycle line is written after the hook settles.

## 6.9.4

### Patch Changes

- 83e771c: `autoRedact` now masks values inside `Headers`, `URL`, `URLSearchParams`, `Map`, and `Set` objects. Before, these passed through unchanged and serialized with their original values. Compound key names such as `newPassword`, `apiSecret`, `aws_secret_access_key`, `authToken`, and `X-CSRF-Token` now count as sensitive. Every value of a repeated query parameter and every percent-encoded path segment is checked.
- d6e5b08: Correct the `useAsyncLocalStorage` documentation: the request-scoped `log` is always available on the handler context. The option only makes `useLogger()` return the current request's logger from anywhere in the request.
- e5acc3a: A request answered with Elysia's `status()` helper is now logged with the status the client received, not 200 or 500. This covers a returned `status()`, a thrown one, and one returned from `beforeHandle`. The message is the string body, or the status text when the body is not a string. A returned `Response` keeps its own status over `set.status` unless it is 200, as in Elysia. Requests that reach neither `onAfterHandle` nor `onError` now get their log line instead of none. These are an auth `resolve` that returns `status(401)` and an error that an app-wide `onError` registered before the plugin answers.
- a7ec6d2: Logging no longer fails a request. An error whose message is an object, such as `throw status(401, { error: 'unauthorized' })` in `onRequest`, no longer turns the response into a 500, and a BigInt or circular value in request context no longer crashes requests that print `{context}`. The Axiom, Better Stack, Datadog and Loki adapters write BigInts as strings and circular references as `"[Circular]"` instead of dropping the whole batch. Context-tree keys and structured error fields are sanitized like values. Any other failure while building a log record is reported to `onError` with the new `sink: 'format'`.
- c197893: WebSocket logging tracks each connection by Elysia's underlying socket (`ws.raw`) instead of the wrapper Elysia creates for every event. Message and close lines report the time since the connection opened instead of about 0 ms, context merged with `mergeContext(ws, …)` in one event is still there in the next, and the connection's state is released on close. `wrapWs` throws a `TypeError` when its first argument is not the route path.

## 6.9.3

### Patch Changes

- 54a5aeb: Internal cleanup from moving the repo's lint and format tooling from Biome to oxlint + oxfmt. Exported names and types are unchanged, apart from `resolveSampling`'s first parameter becoming optional, so `resolveSampling()` compiles and calls that pass `undefined` still do.
  
  - Promise chains inside the batch queue, file sink and shutdown flush became `async` helpers that run their work in the same order.
  - Deferred promises use `Promise.withResolvers`, so the package now declares `engines.node >=22`, the floor chalk 6 already set.
  - Every regular expression carries the `u` flag. Two matches move on unusual input: the user-agent enricher's case-insensitive patterns also fold `ſ` (U+017F) to `s` and the Kelvin sign to `k`, and a `?` in a sampling glob matches one code point rather than one UTF-16 unit, which only differs for a decoded path containing an astral character such as an emoji.
- 54a5aeb: Adapters read `Retry-After` by RFC 9110's grammar. Only a bare digit string is delta-seconds, so `1e3` and `0x10` no longer read as 1 s and 0 s, and `+5` and `5.5` no longer read as 5 s. An HTTP-date already in the past is ignored instead of retrying with no delay. Either way the adapter falls back to its jittered backoff.

## 6.9.2

### Patch Changes

- 1eccc41: Console method colours work again: the method was padded before the colour lookup, so every method except `OPTIONS` and `CONNECT` rendered in the fallback white.

## 6.9.1

### Patch Changes

- 83c935e: Built-in adapters no longer follow HTTP redirects on ingest requests, so a credential header cannot be forwarded to another origin; a redirect now fails the batch and is reported like any other transport error. Endpoint URLs from options or env vars are validated when the transport is created and must use `http:` or `https:`.
- 10a8889: A failed gzip during rotation no longer skips `maxFiles` cleanup and is reported once. `timestamp.translateTime` understands pino-pretty's `SYS:standard`, `SYS:<pattern>` and `UTC:<pattern>` forms on the console line. `resolveOptions` now rejects `slowThreshold` greater than `verySlowThreshold` and a numeric `logRotation.maxFiles` that is not a positive integer.
- 8249fa9: `wrapWs` now forwards the close `code` and `reason` to your `close` hook and logs them on the "WebSocket closed" line; a hook that throws no longer skips the lifecycle log or leaks the connection's context; message logs report `payloadType: 'binary'` for `ArrayBuffer`/typed-array frames.

## 6.9.0

### Minor Changes

- 01c0a37: Add `logixlysia/desertant`: `withRedaction()` wraps a transport so every record passes through an injected PII redactor before delivery, masking free-text PII — names, addresses, phone numbers, national IDs — that the pattern-based `autoRedact` pass cannot match. `NeuralRedactorSource` accepts a redactor, promise, or loader; whether processing stays local depends on the selected source.

  The redactor is injected rather than imported, so logixlysia gains no dependency. Redaction runs off the request path, preserves log order, and bounds its queue. Records that fail model loading or redaction are dropped and reported by default; the original record is forwarded only when `onFailure: 'forward'` is explicitly configured.

- bd4b5ba: Export `HttpError` (with `HttpErrorInit` and `HttpErrorPayload` types) and a named `logixlysia` export from the package entry, as the docs and README already describe. Ship the LICENSE file in the npm tarball.
- 8479941: Transports may now implement optional `flush()` and `close()`. The plugin flushes every transport and the file sink when the Elysia app stops, bounded by the new `config.flushTimeoutMs` (default 5000 ms; `0` disables waiting). A timeout is reported through `config.onError` with `sink: 'shutdown'`. `flushLogixlysia(options)` is exported for callers who need to drain (and optionally close) sinks outside the Elysia lifecycle.

### Patch Changes

- 21126ae: Built-in adapters now deliver batches in order (one in-flight send at a time), `flush()` waits for every batch queued before it, and timer-driven flush failures are reported through the transport's `onError` option instead of an unthrottled `console.error`. `postWithRetry` honors `Retry-After` on 429 (capped at 30 s) and releases successful response bodies.
- 110df6b: README: document the built-in adapters, sampling, enrichers, redaction and structured errors.
- 6283f93: `autoRedact` now masks query-string values whose parameter name is sensitive (`token`, `password`, `api_key`, and any `redactKeys` entry), preserves `error.cause` and other non-enumerable error fields instead of dropping them, no longer mistakes dotted version numbers like `120.0.0.0` for IP addresses, and masks IPv6 addresses. Console output sanitizes the message, the raw-URL fallback, and error entries the same way the file sink already does. The Sentry adapter no longer echoes the DSN in its configuration error. The geo enricher bounds header-derived values.
- 3765322: Access logs now report the status of a returned `Response`; a custom log that was filtered out no longer suppresses the access log; an error thrown after the handler produces one final line with the request's real duration and context; in-handler custom logs show the elapsed request time instead of `0ms`; `store.beforeTime` is populated per request; the AsyncLocalStorage logger is reset when a request ends.

## 6.8.1

### Patch Changes

- ad4fce1: Raise the `elysia` peer dependency floor to `^1.4.30`.

## 6.8.0

### Minor Changes

- 7d22709: Add the `logixlysia/axiom` adapter. `createAxiomTransport()` ships logs to an Axiom dataset via the ingest API with batching, retries, and env-based credentials (`AXIOM_API_KEY`, `AXIOM_DATASET`, `AXIOM_ORG_ID`, `AXIOM_URL`). Events keep their nested structure so every field is queryable with APL.
- 7d22709: Add the `logixlysia/better-stack` adapter. `createBetterStackTransport()` ships logs to Better Stack Telemetry using `BETTER_STACK_SOURCE_TOKEN`, supporting both the legacy shared endpoint and the dedicated per-source ingesting hosts (`BETTER_STACK_INGESTING_HOST`). Logs post with a `dt` timestamp, `level`, `message`, and the full meta object.
- 7d22709: Add the `logixlysia/clickhouse` adapter. `createClickHouseTransport()` inserts logs into a ClickHouse table over the HTTP interface using `JSONEachRow` — rows carry `timestamp`, `level`, `message`, and an `attributes` map of the flattened meta. Database and table names are validated as plain identifiers, and ISO timestamps parse via `date_time_input_format=best_effort`.
- 7d22709: Add the `logixlysia/datadog` adapter. `createDatadogTransport()` ships logs to Datadog's v2 logs intake (`DD_API_KEY`, `DD_SITE` for regions). The log level lands in the `status` attribute for Datadog's default remapper, the HTTP response status follows the standard `http.status_code` attribute, and the full meta object rides along as searchable attributes.
- f8f6960: Add `config.enrichers` and the `logixlysia/enrichers` subpath. An enricher contributes fields to the request context once and they reach every sink at once — console tree, file logs, and all transports. Four are built in: `traceparentEnricher()` parses the W3C `traceparent` header directly, with no OpenTelemetry SDK required, so logs link to traces in Sentry, HyperDX, or any OTLP backend; `userAgentEnricher()` adds browser, OS, device, and bot fields; `geoEnricher()` reads the geo headers Vercel, Cloudflare, and Netlify already attach; `sizeEnricher()` records `requestBytes` and `responseBytes`. Custom enrichers are a bare function (request phase) or an object with `request` and `response` phases. A hook that throws is reported via `onError` with the new `sink: 'enricher'` and skipped, never failing the request.
- 7d22709: Add the `logixlysia/hyperdx` adapter. `createHyperDXTransport()` ships logs to HyperDX (cloud or self-hosted collectors) as OTLP JSON over HTTP, authenticated with `HYPERDX_API_KEY`. Meta fields become dot-notation log attributes searchable in the HyperDX UI.
- 7d22709: Add the `logixlysia/loki` adapter. `createLokiTransport()` pushes logs to Grafana Loki (self-hosted or Grafana Cloud with basic auth, multi-tenant via `X-Scope-OrgID`). Streams are labeled with low-cardinality `service_name` and `level`; the log line is the message and full meta as JSON, ready for LogQL's `| json`.
- 7d22709: Add the `logixlysia/otlp` adapter. `createOtlpTransport()` ships logs to any OTLP/HTTP logs endpoint as `ExportLogsServiceRequest` JSON — OpenTelemetry Collectors, Grafana Cloud, New Relic, Honeycomb, SigNoz, and other OTLP-compatible backends. Honors the standard `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS`, and `OTEL_SERVICE_NAME` variables.
- 7d22709: Add the `logixlysia/posthog` adapter. `createPostHogTransport()` captures logs as PostHog events via the batch API (`POSTHOG_API_KEY`, `POSTHOG_HOST` for EU/self-hosted). Meta fields become dot-notation event properties, and logs carrying a `userId` in the request context are linked to PostHog persons via `distinct_id`.
- f8f6960: Add head + tail sampling via `config.sampling`. Head sampling keeps a percentage of records per level (`{ INFO: 10 }`; levels left out keep everything), so log spend stops scaling one-for-one with traffic. Tail sampling buffers what head dropped and replays it when the finished request matches `status`, `durationMs`, or a path glob — failures and slow paths keep their full log trail instead of losing nine lines in ten. Dropped records skip context merging, redaction, formatting, and every sink; replayed ones keep the duration they had when captured.
- 7d22709: Add the `logixlysia/sentry` adapter. `createSentryTransport()` ships structured logs to Sentry (Explore > Logs) via the envelope endpoint using `SENTRY_DSN` — no Sentry SDK required. Every meta field becomes a typed, searchable attribute, and `trace_id` from the request context links logs to traces.
- f8f6960: `HttpError` now carries the context that makes a failure actionable: `code` (a stable identifier the client can branch on, unlike the message), `why`, `fix`, `link`, and `internal`. The first four appear in both the log and the response body; `internal` is log-only — it is non-enumerable and excluded from `toJSON()`, so no serializer can put it in a response. Error details also render in the console context tree for 4xx responses now, not just 5xx. Fully backward compatible: `new HttpError(404, 'Not found')` still responds with the bare message, and only an error carrying at least one client-facing field responds as JSON.
- f8f6960: The request-scoped logger is now generic over your field type: `logixlysia<CheckoutFields>()` types `log.mergeContext()` and the per-call `context` argument as `Partial<CheckoutFields>`, so TypeScript rejects a misspelled `user_id` before it splits your dashboard query in two. `useLogger<CheckoutFields>()` takes the same parameter for code outside the handler. Type-only with no runtime cost, and the default keeps every key allowed, so existing untyped code is unaffected.

## 6.7.0

### Minor Changes

- 64333ca: `logRotation.interval` now actually rotates. The live file's age (from
  filesystem creation time, falling back to open time where the filesystem
  reports none) is checked after every write, and the file rotates on the
  first write after the interval elapses — no timers, so an idle process
  rotates on its next write rather than on a wall-clock schedule. When both
  `maxSize` and `interval` are set, whichever trigger is crossed first
  rotates. Previously `interval` was accepted and format-validated but
  never triggered rotation; configs that already set it will begin rotating
  on upgrade.
- 964e60c: `autoRedact` now redacts by sensitive key/header names (authorization, cookie, x-api-key, password, secret, token, session, …) in addition to value patterns; new `config.redactKeys` extends the list, and pino gets matching `redact.paths` defaults.
- 1e949a1: Harden log output: file-sink lines, client IPs, and context-tree values are sanitized (control characters escaped/stripped, lengths bounded); malformed inbound request IDs are replaced with generated ones; log files/dirs are created with `0600`/`0700` modes, configurable via `logFileMode`/`logDirMode` (existing files keep their mode).
- 3267e1f: Internal log/error pipelines are unified: error-path logs now honor the same sink gates and console-method-by-level as success-path logs (a 4xx warning now prints via `console.warn` instead of `console.error`). New `config.onError` hook surfaces transport/file/rotation sink failures to your code.
- 11a0cd2: Validation errors no longer log the submitted request body (`found`/`errors`) by default — messages are normalized to the failed paths only. Set `config.logErrorPayload: true` to restore payload logging. Raw Error objects are no longer passed into transport meta.

### Patch Changes

- efab720: File sink now holds an open file handle, batches same-tick lines into single writes, creates the log directory once, and tracks file size in memory — removing the per-line mkdir/open/stat syscalls. Rotation behavior is unchanged.
- 69b83aa: Per-request logging is faster: format tokens are computed only when present in the log format, colors/thresholds/service are resolved once per logger, URL parsing and duration sampling happen once per emission, internal context reads no longer clone, WebSocket synthetic requests are memoized per path, and `autoRedact` returns the original object untouched when nothing needs redacting.
- ad0a2e6: pino is now constructed lazily on first access to `store.pino`/`logger.pino` (or eagerly when `config.pino` is set), instead of on every plugin instantiation. Dead internal helpers `formatLine`, `logWithPino`, and `renderContextTreeLines` were removed (they were never exported from the package).
- 6c26cc2: Remove the unused `ai` peer dependency, mark `typescript` as an optional peer and widen it to the proven TS 5.x floor, and align the package tsconfig with the shared monorepo base.
- 30869f4: Internal type reorganization: the config object is now composed of named sub-interfaces (`FormattingConfig`, `OutputConfig`, `RedactionConfig`, …) behind the same `Options` shape; `HttpError` moved to a dedicated module. All public import paths and names are unchanged.

### Correction (2026-08-10)

The 5.3.0 entries "log-rotation: implement complete rotation with
interval support" (673b800, 9016a51) added the `interval` config field
and its format validation, but did not wire it to actually trigger
rotation — `interval` was a no-op from 5.3.0 until the lazy-on-write
implementation landed on 2026-08-10. See
`plans/spikes/021-interval-rotation-decision.md` for the investigation.

## 6.6.1

### Patch Changes

- 8d86149: Bump `chalk` from 5 to 6. Chalk 6 requires Node.js 22 or newer, so this raises the effective minimum runtime for `logixlysia`. The colouring API used by the logger is unchanged.
- b0f6078: Fix the per-file write/compression mutex: locks are now registered synchronously, so concurrent same-tick writes to one log file no longer interleave with rotation (previously could drop or tear lines).
- ded5689: Track request start time per-request instead of in Elysia app-global state; logged durations are now correct when requests overlap.
- 3660d08: Reject invalid log-rotation sizes (empty, negative, non-finite) and validate `logRotation`/`preset` config at plugin construction instead of failing silently per write.
- b96dd49: String `set.status` values (e.g. `'Not Found'`) now log their real status code and severity instead of `200 INFO`, and thrown 4xx errors log as WARNING (matching the success-path severity ladder) instead of always ERROR.
- 2204ee3: Transport meta now carries a JSON-serializable `durationMs` number instead of a BigInt `beforeTime` (which made `JSON.stringify` throw in every serializing transport), and transport failures are reported to stderr (rate-limited) instead of being silently swallowed.

## 6.6.0

### Minor Changes

- 4660c5d: Add support for request-scoped logger context propagation using `AsyncLocalStorage` and export a global `useLogger()` hook.
- 51f1ca9: Add support for structured HTTP error logging, formatting properties such as `why`, `fix`, `link`, and `internal` inside the development context tree console log.

### Patch Changes

- 04e1a2f: Fix thread-stream worker crash when using pino-pretty in Bun by initializing pretty print streams synchronously on the main thread.

## 6.5.1

### Patch Changes

- 9cb2480: Add Request ID middleware, `{requestId}` custom log token, preset integrations, and expand telemetry unit tests for OTel & AI.
- bcc4ce2: Fix `autoRedact` crashing routes with a request body. `redactRequest` no longer re-attaches the original (possibly already-consumed) request stream to its logging-only clone, which avoids the `ReadableStream has already been used` error when a redacted URL/header/method coincides with a parsed body (#329).

## 6.5.0

### Minor Changes

- 88ecd4c: Add `logixlysia/ai` subpath with `mergeAIMetrics` for LLM usage fields on access logs.
- 23f4b42: Add `logixlysia/otel` subpath with `injectTraceContext` for optional OpenTelemetry span correlation.
- 981de26: Add `preset` option (`dev`, `prod`, `json`) with `resolveOptions` for opinionated environment defaults.
- d576f99: Add request-scoped context accumulation via `mergeContext` and `getContext`, merged into automatic access logs. Export `createLogger` and `createPluginLogger` for advanced setups.
- cbe9d2c: Add `wrapWs` for WebSocket open, message, and close lifecycle logging with request context support.

### Patch Changes

- d3d15b4: Add `default` export conditions for Node and tsx resolution of `logixlysia`, `logixlysia/otel`, and `logixlysia/ai`.

  Allow `Request` or WebSocket objects as keys for `mergeContext` and `getContext`.

## 6.4.0

### Minor Changes

- e285af6: Added `logQueryParams` configuration option and `{query}` token to allow including request query strings in the logs.

### Patch Changes

- 712b2ba:
  - Optimized log formatting performance by replacing multiple `.replaceAll()` calls with a single-pass regex replacement in `formatLogOutput` and `formatTimestamp`.
  - Optimized `getIp` string slicing to reduce array allocations.
  - Fixed a bug where padded HTTP methods (e.g., `GET`) lost their color formatting.
  - Added early bailout logic to bypass allocations and system calls when logging is effectively disabled, significantly improving disabled-state benchmark performance.

## 6.3.2

### Patch Changes

- 85691b3: Add `autoRedact` configuration option to automatically scrub sensitive PII (emails, IPs, credit cards, JWTs) from log messages, context objects, and errors before they are outputted.

## 6.3.1

### Patch Changes

- 070d0be: Fix log rotation reliability and safety issues by serializing concurrent file operations, making cleanup resilient to partial failures, improving file-operation error visibility, hardening URL parsing/compression paths, and preventing rotated filename collisions under high concurrency.
- c6b87cd: Fix a race condition in file and compression lock acquisition to ensure concurrent writes and rotations are serialized correctly.

## 6.3.0

### Minor Changes

- b92698a: - Add `formatLogOutput` with optional multi-line context tree; keep `formatLine` as a deprecated alias returning the main line only.
  - New config: `service`, `slowThreshold`, `verySlowThreshold`, `showContextTree`, `contextDepth`; default format includes `{icon}`, `{service}`, `{statusText}`, and `{speed}` tokens.
  - Startup banner shows URL and optional logixlysia package version in a boxed layout.

## 6.2.3

### Patch Changes

- afd4c83: Fix TypeScript inference for WebSocket `ws.data` and context `store` after `.use(logixlysia())` ([#220](https://github.com/PunGrumpy/logixlysia/issues/220)).
- 0889128: Fix `ERR_IMPORT_ATTRIBUTE_MISSING` error on Node.js by avoiding ESM `package.json` import and using `createRequire(import.meta.url)` for startup banner JSON loading instead.

## 6.2.2

### Patch Changes

- f87971e: Fix display banner when using node adapter

## 6.2.1

### Patch Changes

- a58bb01: Fix WebSocket `ws.data` type inference when using logixlysia (closes #220)

  The `LogixlysiaStore` index signature caused the combined store type to become `Record<string, unknown>`, overwriting the WebSocket context's `ws.data` type. Removed the index signature so `ws.data` preserves its proper type in WebSocket handlers.

- 910f7fa: Fix Node.js v25+ compatibility for startup banner (closes #231)

  The banner extension imported `elysia/package.json` without the required import attribute, causing `ERR_IMPORT_ATTRIBUTE_MISSING` when running on Node.js. Added `with { type: "json" }` to the import so the package works on both Bun and Node.js.

## 6.2.0

### Minor Changes

- 2d90fd7: Enhance prettyPrint configuration support and documentation.

### Patch Changes

- 449cad5: Fix prettyPrint transport handling and align documentation types.
- ecfb2e8: Publish only dist artifacts to npm.

## 6.1.0

### Minor Changes

- e58213b: Move `elysia` from dependencies to peerDependencies to follow best practices for Elysia plugins and avoid duplicate dependency installations.

### Patch Changes

- 43b2ef5:

  ### Added
  - Add `logFilter` configuration option to filter logs by level
  - Add `LogFilter` interface with `level` property to specify allowed log levels
  - Implement filtering logic in logger to prevent processing of filtered log levels
  - Add comprehensive tests for log filtering functionality

  ### Fixed
  - Fixed TypeScript error where `logFilter` property was missing in configuration type

  ### Changed
  - Updated TypeScript interfaces to support the new `logFilter` configuration option

- f09e27e: Fix `customLogFormat` being ignored for error logs. Error logs now properly respect the `customLogFormat` configuration instead of using a hardcoded `console.error` format. Also adds missing `RequestInfo` type definition.

## 6.0.1

### Patch Changes

- 0051602: Add readme in Logixlysia
- 85ee521: Update correct code

## 6.0.0

### Major Changes

- e953969: BREAKING CHANGE: Major update from PR #171

  This release includes breaking changes that may require updates to your code. Please refer to PR #171 for detailed information about the changes.

## [5.3.0](https://github.com/PunGrumpy/logixlysia/compare/v5.2.0...v5.3.0) (2025-10-11)

### Features

- **log-rotation:** enhance compression handling and documentation ([e874ae4](https://github.com/PunGrumpy/logixlysia/commit/e874ae44eea76a6a0d125c3f2133a56cddfa6d49))
- **log-rotation:** implement complete rotation with interval support ([673b800](https://github.com/PunGrumpy/logixlysia/commit/673b8005b04bb1b3d8ba15e86f6df37b9a5746b6))
- **log-rotation:** implement complete rotation with interval support ([9016a51](https://github.com/PunGrumpy/logixlysia/commit/9016a51db90fb4cc0853a5adfb32eb15623a6a8f)), closes [#138](https://github.com/PunGrumpy/logixlysia/issues/138)
- **pino-integration:** enhance documentation and features for Pino integration ([67c67d7](https://github.com/PunGrumpy/logixlysia/commit/67c67d76a3a710cd4864bbc94256f01a2bef10fa))
- **pino-integration:** enhance documentation and features for Pino integration ([3968a51](https://github.com/PunGrumpy/logixlysia/commit/3968a5161f056986f3ccfcb07031142b542a872f))
- **rotation:** add time-based rotation support in shouldRotate function ([4addd18](https://github.com/PunGrumpy/logixlysia/commit/4addd182cee0aa570092b63fdebbd549294028d6))

### Bug Fixes

- **logger:** add warning for unknown log levels in mapLogLevelToPino function ([b18b044](https://github.com/PunGrumpy/logixlysia/commit/b18b044bab81d8d0018d08924def6950a90040a2))
- **logger:** enhance Pino output handling in emitPinoLog function ([cd9d4b7](https://github.com/PunGrumpy/logixlysia/commit/cd9d4b7d37883fad90e79e91e6f8a7a753dbfff6))
- **logger:** enhance transport handling and client IP logging ([e81d81d](https://github.com/PunGrumpy/logixlysia/commit/e81d81d70b3694fe81db1773a8cbce82af1edd29))
- **logger:** improve error handling in log function ([a1874e1](https://github.com/PunGrumpy/logixlysia/commit/a1874e120154600baaed4109a2b6fe6f99db3181))
- **logger:** improve error stack handling in log function ([ab01fb2](https://github.com/PunGrumpy/logixlysia/commit/ab01fb2170c204e35670ab01b4f42e1187c044ef))
- **pino-integration:** remove outdated best practices link from documentation ([2cb8b0c](https://github.com/PunGrumpy/logixlysia/commit/2cb8b0cba487e77c1bd41acf525f0cd7ceb6f93c))
- **rotation:** improve cache check in shouldRotateByTime function ([9c5ea06](https://github.com/PunGrumpy/logixlysia/commit/9c5ea06e8cbdad2bb8a95369be54daa15cb37d21))
- **rotation:** use basename for file path extraction in getRotatedFiles function ([60f27b0](https://github.com/PunGrumpy/logixlysia/commit/60f27b09f33dc3490b73a036465bf896a40551ca))

## [5.2.0](https://github.com/PunGrumpy/logixlysia/compare/v5.1.1...v5.2.0) (2025-09-21)

### Features

- **logger:** add option for disable internal log ([0a25e46](https://github.com/PunGrumpy/logixlysia/commit/0a25e461b001453c750869df014a30f3fbe7ef0d)), closes [#125](https://github.com/PunGrumpy/logixlysia/issues/125)
- **logger:** add options for file and transport logging control ([8e56b0f](https://github.com/PunGrumpy/logixlysia/commit/8e56b0f39bbd80bd85ed93dc3beea6888ef3f63d))

## [5.1.1](https://github.com/PunGrumpy/logixlysia/compare/v5.1.0...v5.1.1) (2025-08-10)

### Bug Fixes

- preserve existing state when initializing logixlysia store ([484840e](https://github.com/PunGrumpy/logixlysia/commit/484840eab642c1c91f63f07c04258c77e677274b)), closes [#108](https://github.com/PunGrumpy/logixlysia/issues/108)

## [5.1.0](https://github.com/PunGrumpy/logixlysia/compare/v5.0.0...v5.1.0) (2025-06-24)

### Features

- **linter:** add Ultracite cursor rules for improved accessibility and code quality ([94602aa](https://github.com/PunGrumpy/logixlysia/commit/94602aa3e733c22b849c19e1afd474a500dbbff1))
- **logging:** add custom log methods and context support ([7c0c0b9](https://github.com/PunGrumpy/logixlysia/commit/7c0c0b995775ea058853b872d7860b4f789cdb45)), closes [#94](https://github.com/PunGrumpy/logixlysia/issues/94)
- **tests:** add comprehensive tests for route logger functionality ([3ed0670](https://github.com/PunGrumpy/logixlysia/commit/3ed0670fe6cfae1717e4cdc0c882943f827fad96))

### Bug Fixes

- **logging:** improve context serialization in log messages ([ac74afc](https://github.com/PunGrumpy/logixlysia/commit/ac74afc8b10b4b0e3d34144dcb7053da52653738))
- **logging:** prevent duplicate logging when using custom logs ([358f319](https://github.com/PunGrumpy/logixlysia/commit/358f319419e78bc1a206535506ddd6b84d312bfe))
- **logging:** set hasCustomLog to false in logixlysia function ([807d0ec](https://github.com/PunGrumpy/logixlysia/commit/807d0ec09df051ad2a5b9cd5f0d85026424ad06f))

## [5.0.0](https://github.com/PunGrumpy/logixlysia/compare/logixlysia-v4.2.7...logixlysia-v5.0.0) (2025-05-13)

### Features

- add custom logger support ([9ca6874](https://github.com/PunGrumpy/logixlysia/commit/9ca68744da198f02ee601f9facb3ad8ffbbc19f9)), closes [#93](https://github.com/PunGrumpy/logixlysia/issues/93)

### Bug Fixes

- improve server configuration defaults ([91bceb7](https://github.com/PunGrumpy/logixlysia/commit/91bceb797e38b902edb6d36b79399e05a8332e04)), closes [#96](https://github.com/PunGrumpy/logixlysia/issues/96)

## [4.2.2](https://github.com/PunGrumpy/logixlysia/compare/v4.2.1...v4.2.2) (2025-04-14)

### Bug Fixes

- **package:** remove unused devDependencies for cleaner setup ([7dab60f](https://github.com/PunGrumpy/logixlysia/commit/7dab60fcbccac59f8ac092ab4024c6ca249d00c2))

## [4.2.1](https://github.com/PunGrumpy/logixlysia/compare/v4.2.0...v4.2.1) (2025-04-13)

### Bug Fixes

- **ci:** replace lint step with Reviewdog integration for enhanced linting feedback ([81cd883](https://github.com/PunGrumpy/logixlysia/commit/81cd883b29723ffe640cc99dff9716a1613989ef))

## [4.2.0](https://github.com/PunGrumpy/logixlysia/compare/v4.1.2...v4.2.0) (2025-04-13)

### Features

- **docs:** add screenshot to documentation introduction ([800bb17](https://github.com/PunGrumpy/logixlysia/commit/800bb17dcfda88699cd7a0a2dc2e199e5704ce61))
- **website:** add new components and integrate react-fast-marquee ([6332f62](https://github.com/PunGrumpy/logixlysia/commit/6332f622c22fccf4cbadfb2a0099b9fac723f61a))
- **website:** add Open Graph image for enhanced social sharing ([de35d41](https://github.com/PunGrumpy/logixlysia/commit/de35d413bf6a10b06933eb2619d3cb6459618c3e))
- **website:** add transparent mode to navigation title ([9c01757](https://github.com/PunGrumpy/logixlysia/commit/9c01757f8808b5792b792fc1ed56e5b6e26603d2))
- **website:** add website documentation ([82e281c](https://github.com/PunGrumpy/logixlysia/commit/82e281cd5c08fa948ecf103eb70f218e61029142))
- **website:** enhance logging features and update documentation ([fa7ea45](https://github.com/PunGrumpy/logixlysia/commit/fa7ea45ae8c535a22b52e94a46df5931009e013f))
- **website:** initialize new documentation website with Fumadocs ([c864d9f](https://github.com/PunGrumpy/logixlysia/commit/c864d9f00ea6d0250f2db8b20a994975da18185e))
- **website:** integrate GitHub info component into layout ([5cd282c](https://github.com/PunGrumpy/logixlysia/commit/5cd282c072e56d90a7554a78dad1f27e8eb13400))

### Bug Fixes

- **docs:** correct license information in documentation ([e64f156](https://github.com/PunGrumpy/logixlysia/commit/e64f1565a2100a08ee324ddf68769726dcc6d9ff))
- **docs:** update file logging examples for clarity and consistency ([1d8653f](https://github.com/PunGrumpy/logixlysia/commit/1d8653f5aa97f8b6d829a10c0a510fc5a5b7dcae))
- **docs:** update help section for user support ([84e5052](https://github.com/PunGrumpy/logixlysia/commit/84e5052ddf4ef8e636d68be113d866df2d13fd09))
- **playground:** correct class name syntax for overflow visibility ([25ed919](https://github.com/PunGrumpy/logixlysia/commit/25ed919c1592129d8495afbc2927befb0c431fa0))
- **website:** adjust z-index for background image and hero component ([af593a7](https://github.com/PunGrumpy/logixlysia/commit/af593a709d625df06f2f0e7ecff55764be46cdd5))
- **website:** adjust z-index for hero component to improve visibility ([4cc144e](https://github.com/PunGrumpy/logixlysia/commit/4cc144e50c5e0e869e62c3821edd2216acf4cacd))
- **website:** simplify sidebar configuration in layout component ([dc7e479](https://github.com/PunGrumpy/logixlysia/commit/dc7e47962085c4922dcfaad83e1ce0e38dcfeff0))
- **website:** update logo assets and adjust class names ([18c8c57](https://github.com/PunGrumpy/logixlysia/commit/18c8c57a2337f3242e77eb0234afee487039f554))
- **website:** update sidebar configuration to include collapsible property ([2d27ee3](https://github.com/PunGrumpy/logixlysia/commit/2d27ee31b3eeb79505a70dee2fef214a45fb1a9e))

## [4.1.2](https://github.com/PunGrumpy/logixlysia/compare/v4.1.1...v4.1.2) (2025-02-24)

### Bug Fixes

- **logixlysia:** ensure message is a string in response headers ([2f9eeee](https://github.com/PunGrumpy/logixlysia/commit/2f9eeeeb1ec1ab7454e6633c28aa112963f54ed6)), closes [#74](https://github.com/PunGrumpy/logixlysia/issues/74)

## [4.1.1](https://github.com/PunGrumpy/logixlysia/compare/v4.1.0...v4.1.1) (2025-01-31)

### Bug Fixes

- **package:** wrong place @elysiajs/swagger and move to devDependencies ([a5e1a96](https://github.com/PunGrumpy/logixlysia/commit/a5e1a96606f53883a50331a94c1ba844dff67dc3))

## [4.1.0](https://github.com/PunGrumpy/logixlysia/compare/v4.0.0...v4.1.0) (2025-01-31)

### Features

- **logging:** add status string parsing and error handling ([32800ac](https://github.com/PunGrumpy/logixlysia/commit/32800acb0fbfdf957e2975b5773b0a350e3af0d8)), closes [#71](https://github.com/PunGrumpy/logixlysia/issues/71)

## [4.0.0](https://github.com/PunGrumpy/logixlysia/compare/v3.7.0...v4.0.0) (2024-10-28)

### ⚠ BREAKING CHANGES

- **timestamp:** The timestamp format in logs will now respect the new timestamp configuration options when provided

### Features

- **timestamp:** add customize timestamp formatting ([5a4e2a5](https://github.com/PunGrumpy/logixlysia/commit/5a4e2a5230443761d8c2ca99d9ebc586ff26a8c0)), closes [#69](https://github.com/PunGrumpy/logixlysia/issues/69)

## [3.7.0](https://github.com/PunGrumpy/logixlysia/compare/v3.6.2...v3.7.0) (2024-09-26)

### Features

- **optional:** add startup message config ([#66](https://github.com/PunGrumpy/logixlysia/pull/66)) ([c7a76db](https://github.com/PunGrumpy/logixlysia/commit/c7a76dbc0f30f4c9c607b52dedc49979e26b67ec)) by [@n0ky4](https://github.com/n0ky4)

## [3.6.2](https://github.com/PunGrumpy/logixlysia/compare/v3.6.1...v3.6.2) (2024-09-18)

### Bug Fixes

- **logtofile:** store error to log file ([1bb2d07](https://github.com/PunGrumpy/logixlysia/commit/1bb2d07ae0c815742a9eb7c930ac8487ac287b2c)), closes [#63](https://github.com/PunGrumpy/logixlysia/issues/63)

## [3.6.1](https://github.com/PunGrumpy/logixlysia/compare/v3.6.0...v3.6.1) (2024-08-21)

### Performance Improvements

- **logger:** improve performance and fix TypeScript errors ([d3ed751](https://github.com/PunGrumpy/logixlysia/commit/d3ed751041443b9bd2ce53350994e1443df40971))

## [3.6.0](https://github.com/PunGrumpy/logixlysia/compare/v3.5.0...v3.6.0) (2024-07-24)

### Features

- **custom-log:** add unix epoch timestamp option on `customLogFormat` configuration ([58d3e5b](https://github.com/PunGrumpy/logixlysia/commit/58d3e5b89bfef86aed1f5daa70d9a39982750073)), closes [#56](https://github.com/PunGrumpy/logixlysia/issues/56)
- **transports:** add custom tranporter support for flexible logging ([69e1b89](https://github.com/PunGrumpy/logixlysia/commit/69e1b8991d323d8463fb81cf5bf1b441f678318b)), closes [#51](https://github.com/PunGrumpy/logixlysia/issues/51)

## [3.5.0](https://github.com/PunGrumpy/logixlysia/compare/v3.4.0...v3.5.0) (2024-07-11)

### Features

- **config:** add option to toggle server start banner display ([c975cd6](https://github.com/PunGrumpy/logixlysia/commit/c975cd6da94e39d055cdf7bc43cc1ed1eec4971e)), closes [#52](https://github.com/PunGrumpy/logixlysia/issues/52)

## [3.4.0](https://github.com/PunGrumpy/logixlysia/compare/v3.3.2...v3.4.0) (2024-06-17)

### Features

- **logger:** add file logging capability ([6d913a3](https://github.com/PunGrumpy/logixlysia/commit/6d913a3dcc6cbba40bcaa4b6c4c4a4b474a90969))

### Bug Fixes

- **logger:** remove ANSI color codes from log files ([df42315](https://github.com/PunGrumpy/logixlysia/commit/df423151399f9436121b0d5d4a9b0424befdc835))

## [3.3.2](https://github.com/PunGrumpy/logixlysia/compare/v3.3.1...v3.3.2) (2024-06-06)

### Bug Fixes

- **npm-ignore:** accidentally ignore `tsconfig.json` ([85997f7](https://github.com/PunGrumpy/logixlysia/commit/85997f7dd8bb22b4811a7555e0a56e0cfb3ee269))

## [3.3.1](https://github.com/PunGrumpy/logixlysia/compare/v3.3.0...v3.3.1) (2024-06-01)

### Bug Fixes

- **deps:** move `ESLint` and related packages to dev dependencies ([98de50c](https://github.com/PunGrumpy/logixlysia/commit/98de50c6c3bffc5939963ebd04563204c7c70793)), closes [#46](https://github.com/PunGrumpy/logixlysia/issues/46)

## [3.3.0](https://github.com/PunGrumpy/logixlysia/compare/v3.2.0...v3.3.0) (2024-05-22)

### Features

- **color:** new color for methods (matching Postman color) ([0528886](https://github.com/PunGrumpy/logixlysia/commit/0528886ef9fdaa466e4b78b46fb09d31731b0520))

## [3.2.0](https://github.com/PunGrumpy/logixlysia/compare/v3.1.0...v3.2.0) (2024-05-07)

### Features

- update logger function name for clarity ([9badffc](https://github.com/PunGrumpy/logixlysia/commit/9badffc286fc13feda9eeffd28881990ae437c9f))

## [3.1.0](https://github.com/PunGrumpy/logixlysia/compare/v3.0.2...v3.1.0) (2024-04-09)

### Features

- **logger:** add log filtering functional ([af7d9ec](https://github.com/PunGrumpy/logixlysia/commit/af7d9ec5b2bb5ff5942d1a586be23a9d23a2c1cf)), closes [#38](https://github.com/PunGrumpy/logixlysia/issues/38)

### Bug Fixes

- CI/CD GitHub Actions ([3c40092](https://github.com/PunGrumpy/logixlysia/commit/3c40092bd0ac7bf8bd601a299453cf5080224234))

## [3.0.2](https://github.com/PunGrumpy/logixlysia/compare/v3.0.1...v3.0.2) (2024-04-08)

### Bug Fixes

- **logger:** add `config` property for logging configuration ([27d80eb](https://github.com/PunGrumpy/logixlysia/commit/27d80eb6b0c3a4a40a96738b235d9bc6b117c804))

## [3.0.1](https://github.com/PunGrumpy/logixlysia/compare/v3.0.0...v3.0.1) (2024-04-08)

### Bug Fixes

- **logger:** use correct status code in error log message ([a3ec49c](https://github.com/PunGrumpy/logixlysia/commit/a3ec49cd3fc1dc7f01a29b21e4de9cf543329c43)), closes [#33](https://github.com/PunGrumpy/logixlysia/issues/33)

## [3.0.0](https://github.com/PunGrumpy/logixlysia/compare/v2.3.1...v3.0.0) (2024-04-08)

### ⚠ BREAKING CHANGES

- Added support for custom log format in the logger
- Enhanced flexibility for define thier preferred log message structure

### Features

- **options:** add support for custom log format ([acc9380](https://github.com/PunGrumpy/logixlysia/commit/acc9380ea25691e7d7fec175094cb6a9878b6c69))

## [2.3.1](https://github.com/PunGrumpy/logixlysia/compare/v2.3.0...v2.3.1) (2024-04-07)

### Bug Fixes

- **index:** remove duplicate logging when options IP enabled ([2e99bd6](https://github.com/PunGrumpy/logixlysia/commit/2e99bd628b7160fb43161ca08e49f711b74e8666))

## [2.3.0](https://github.com/PunGrumpy/logixlysia/compare/v2.2.3...v2.3.0) (2024-04-06)

### Features

- **logger:** handle HTTP errors and log with appropriate status code ([276b3c4](https://github.com/PunGrumpy/logixlysia/commit/276b3c41334bcf1cefd032ae11f71fb8cda2bc9a)), closes [#24](https://github.com/PunGrumpy/logixlysia/issues/24)

## [2.2.3](https://github.com/PunGrumpy/logixlysia/compare/v2.2.2...v2.2.3) (2024-04-06)

### Bug Fixes

- **error-log:** add global to `onError` ([e217baa](https://github.com/PunGrumpy/logixlysia/commit/e217baad9f72fa3e866f959f371768ed2ed22e33))
- **ts2488:** that method return an iterator ([35da93f](https://github.com/PunGrumpy/logixlysia/commit/35da93f75e34ff212ddd31ff951425551f31c764))

## [2.2.2](https://github.com/PunGrumpy/logixlysia/compare/v2.2.1...v2.2.2) (2024-04-06)

### Bug Fixes

- **eslint:** change to use `eslint.config.cjs` instead `.eslintrc.cjs` ([506a33b](https://github.com/PunGrumpy/logixlysia/commit/506a33bc6540614a0b912ddedec109b2215affa3))
- package.json to reduce vulnerabilities ([f768e88](https://github.com/PunGrumpy/logixlysia/commit/f768e88acd7d7c1faf32dab06a467c2cd6ba8f9c))

## [2.2.1](https://github.com/PunGrumpy/logixlysia/compare/v2.2.0...v2.2.1) (2024-03-19)

### Bug Fixes

- **index:** remove `onBeforeHandle` for avoid repeat logging ([4c6f0b9](https://github.com/PunGrumpy/logixlysia/commit/4c6f0b9912a4319ada15ad2a5110a9ed34f08a11))

### Reverts

- **deps:** new come back to old version ([361ac6b](https://github.com/PunGrumpy/logixlysia/commit/361ac6b2821ac897c1a4658cbfa1b5eb1a190804))

## [2.2.0](https://github.com/PunGrumpy/logixlysia/compare/v2.1.0...v2.2.0) (2024-03-19)

### Features

- **options:** add show ip ([4e997c5](https://github.com/PunGrumpy/logixlysia/commit/4e997c557e9aef6046a93e0cab9fe11a87df3430))

### Bug Fixes

- **logger:** change to use array and push them ([3feefb7](https://github.com/PunGrumpy/logixlysia/commit/3feefb7a8dddc42c4eec54de40ab9dd8d5c70e70))

## [2.1.0](https://github.com/PunGrumpy/logixlysia/compare/v2.0.2...v2.1.0) (2024-01-25)

### Features

- **logger:** implement asynchronous logging functionality ([1017af0](https://github.com/PunGrumpy/logixlysia/commit/1017af0a28bd6121a85ec814a9177fd303c2572c))

## [2.0.2](https://github.com/PunGrumpy/logixlysia/compare/v2.0.1...v2.0.2) (2024-01-07)

### Bug Fixes

- **logger:** change time from `iso` to `local` ([33ff28a](https://github.com/PunGrumpy/logixlysia/commit/33ff28a4a41db1dda7ca224e4807bd2451b95985))

## [2.0.1](https://github.com/PunGrumpy/logixlysia/compare/v2.0.0...v2.0.1) (2024-01-03)

### Bug Fixes

- **index:** elysia `0.8.8` doesn't contain `app` variable ([72f2314](https://github.com/PunGrumpy/logixlysia/commit/72f2314adf392b2e5387bb731f1417bf689e2dd9))

## [2.0.0](https://github.com/PunGrumpy/logixlysia/compare/v1.0.0...v2.0.0) (2023-11-19)

### Features

- **ci/cd:** separate deploy workflows from ci workflows ([e0344ae](https://github.com/PunGrumpy/logixlysia/commit/e0344ae32f711d140b1c914164e8eb7a57181558))

## 1.0.0 (2023-11-18)

### Features

- add example for test ([8f0f1ee](https://github.com/PunGrumpy/logixlysia/commit/8f0f1ee01de5e5c639687bf0971f0347c3516ed0))
- add log on start ([f1adeb9](https://github.com/PunGrumpy/logixlysia/commit/f1adeb9c620b42a2639ea6f01fa3e0ebd583ee8f))
- add logger format and enhance logging functionality ([c0887e8](https://github.com/PunGrumpy/logixlysia/commit/c0887e8eed6142a476d2fd7eb343ef6933e26d31))
- add new style on logging ([f1d9583](https://github.com/PunGrumpy/logixlysia/commit/f1d95832eacd6528c23454b914c61e09b4c1b83a))
- **ci:** add google automated workflows ([526e069](https://github.com/PunGrumpy/logixlysia/commit/526e0695029b0235a268445fd1c72b267c030c13))
- setting environment ([6f5e553](https://github.com/PunGrumpy/logixlysia/commit/6f5e553744999c70de1d8fb1b42a5eb7b75d8798))

### Bug Fixes

- change name ([ee0c164](https://github.com/PunGrumpy/logixlysia/commit/ee0c1645be16a582c4df03874fdf0712e27a9e6a))
- change to use chalk instead piccolors ([b2fe4f5](https://github.com/PunGrumpy/logixlysia/commit/b2fe4f5a8dce51731e1729b9b0f2c7a15d280978))
- **types:** add types ([38e1f63](https://github.com/PunGrumpy/logixlysia/commit/38e1f63b4b92f4829772d638d45d7bad8182dbdc))
- update jsdocs and add new banner ([226c7eb](https://github.com/PunGrumpy/logixlysia/commit/226c7ebac504f661e58a9581c54e1937dfbea4a8))
- **utils:** update jsdocs ([8cab996](https://github.com/PunGrumpy/logixlysia/commit/8cab996e757d997d3a05183e85d4bfe684fdb11d))
