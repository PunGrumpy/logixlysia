# Implementation Plans

## December 2026 twenty-fourth pass (430–447): secrets in names, URLs and error text, `AggregateError`, missing files, five adapter and enricher fixes, CI and docs

Written on 2026-12-22 from a read-only audit at commit `3f061070`, run in four lanes: redaction, the adapters and enrichers, the plugin core, and CI and docs. The maintainer asked for an audit against a sibling logging library, which by request is named only on the comparison and migration pages. The branches are `improve/p24-*`.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [430](430-numbered-and-joined-secret-names-are-masked.md) | `autoRedact` masks `password2`, `PGPASSWORD` and `accesstoken` | P1 | S | — | DONE — [PR #970](https://github.com/PunGrumpy/logixlysia/pull/970) — squash-merged as `ed7fa57d` |
| [431](431-a-url-in-text-hides-its-whole-password-and-its-address.md) | A URL in free text hides a password that holds `@`, and an IPv4 host | P1 | S | 430 (same file) | DONE — [PR #972](https://github.com/PunGrumpy/logixlysia/pull/972) — squash-merged as `7d700ed2` |
| [435](435-posthog-events-do-not-carry-the-servers-location.md) | PostHog events do not give a user the server's location | P1 | S | — | DONE — [PR #961](https://github.com/PunGrumpy/logixlysia/pull/961) — squash-merged as `f92a3657` |
| [432](432-secret-names-in-error-text-are-masked.md) | `autoRedact` masks `password=…` and `"client_secret":"…"` inside an error message | P2 | M | 431 (same file) | DONE — [PR #974](https://github.com/PunGrumpy/logixlysia/pull/974) — squash-merged as `d350e13b` |
| [433](433-an-aggregate-error-logs-its-reasons.md) | An `AggregateError` logs the errors it holds | P2 | M | — | DONE — [PR #969](https://github.com/PunGrumpy/logixlysia/pull/969) — squash-merged as `b9edd00c` |
| [447](447-a-missing-file-is-logged-as-500.md) | A returned file that does not exist is logged as the 500 the client gets | P2 | M | — | DONE — [PR #971](https://github.com/PunGrumpy/logixlysia/pull/971) — squash-merged as `993b495c`; the part for `group()` and `aot: false` was dropped after review |
| [436](436-a-logged-client-error-opens-no-datadog-issue.md) | A logged 4xx error does not open a Datadog issue | P2 | S | — | DONE — [PR #962](https://github.com/PunGrumpy/logixlysia/pull/962) — squash-merged as `8520b0ef` |
| [437](437-cloudflare-city-names-are-read-as-utf-8.md) | `geoEnricher` reads Cloudflare's city names as UTF-8 | P2 | S | — | DONE — [PR #965](https://github.com/PunGrumpy/logixlysia/pull/965) — squash-merged as `1833b504` |
| [440](440-tokens-per-second-leaves-out-hidden-reasoning.md) | `tokensPerSecond` does not count reasoning tokens made before the first text | P2 | S | — | DONE — [PR #963](https://github.com/PunGrumpy/logixlysia/pull/963) — squash-merged as `74f41cf4` |
| [442](442-the-playground-smoke-job-does-not-wait.md) | The playground smoke job starts with the other jobs | P2 | S | — | DONE — [PR #958](https://github.com/PunGrumpy/logixlysia/pull/958) — squash-merged as `51c7f7a9` |
| [443](443-child-tests-run-on-the-same-bun.md) | Tests start their child processes on the Bun that runs them | P2 | S | — | DONE — [PR #959](https://github.com/PunGrumpy/logixlysia/pull/959) — squash-merged as `b46f35a2` |
| [444](444-docs-agree-on-wait-until-and-store-pino.md) | The skill and the configuration page agree on `waitUntil`, and say what `store.pino` does with a `URL` | P2 | S | 434 (same page) | DONE — [PR #976](https://github.com/PunGrumpy/logixlysia/pull/976) — squash-merged as `6fee99af` |
| [445](445-the-comparison-page-matches-the-current-releases.md) | The comparison page matches the other library's current release | P2 | S | — | DONE — [PR #960](https://github.com/PunGrumpy/logixlysia/pull/960) — squash-merged as `7afa11f0` |
| [446](446-direct-streams-on-bun-1-3-are-documented.md) | The docs name the direct stream that Bun 1.3 repeats without end | P2 | S | 447 (same page) | DONE — [PR #973](https://github.com/PunGrumpy/logixlysia/pull/973) — squash-merged as `afb47dfb` |
| [434](434-trace-ids-under-dotted-and-vendor-names-are-kept.md) | A trace id under `dd.trace_id` or `x-b3-traceid` is not masked as a card number | P3 | S | 432 (same file) | DONE — [PR #975](https://github.com/PunGrumpy/logixlysia/pull/975) — squash-merged as `c66a39d0` |
| [438](438-windows-clients-are-not-chrome-os.md) | `userAgentEnricher` does not report PowerShell and Office as ChromeOS | P3 | S | 437 (same file) | DONE — [PR #966](https://github.com/PunGrumpy/logixlysia/pull/966) — squash-merged as `323e98e3` |
| [439](439-railway-and-render-deploys-are-detected.md) | `deploymentEnricher` finds the commit and region on Railway and Render | P3 | S | 438 (same file) | DONE — [PR #968](https://github.com/PunGrumpy/logixlysia/pull/968) — squash-merged as `3ef6a22c`; Render documents no region variable |
| [441](441-sentry-frames-drop-async-on-node.md) | A Sentry frame on Node has no `async` in its file name | P3 | S | — | DONE — [PR #964](https://github.com/PunGrumpy/logixlysia/pull/964) — squash-merged as `dc438272` |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

**Review record.** One branch per plan. Executors and reviewers were all Claude models, at the maintainer's request, which is weaker evidence than a second vendor's. The advisor read every source diff. Separate reviewers ran inputs against the redaction stack, 433, 446 and 447, twice; the small plans had the advisor's read only. CodeRabbit reviewed #958, #959, #966, #968 and #969, and skipped the rest because of its review limit.

- **430.** `ssn_2` and `cvv_2` were still written in clear, because the name kept a trailing hyphen once its number was gone.
- **431.** Reading a password up to the last `@` made compact JSON lose the fields between a URL with a port and a later email. A quote now ends the host after an `@` or a port. One pattern for both kinds of address made a stack trace about 10% slower to redact, so a URL's host has its own.
- **432.** Four rounds of inputs. The message of `log.error(text, { error })` leaked; a value took the backslash of the JSON around it; `Password="a b";` leaked after a `;`; and an empty `?token=` before a closing quote masked the rest of the line. The three kinds of names are now read from the same text and masked once.
- **433.** A limit per error let three nested levels of ten make a line of 584,510 characters. The limit of 10 now holds for a whole line.
- **447.** The first version held the response while it looked for the file, so a handler that deletes its temporary file right after returning it got a 500. The check is now synchronous. In `group()` and with `aot: false` the plugin cannot see the final answer: a version for them logged a false `ENOENT` when another hook answered, and lost the line when a hook threw. It was taken out, and those lines are as before.

**Check of the result.** Four more readers each took a part of `main` with all plans in it: the adapters, the enrichers with CI, all features together in the built package, and every sentence of the changelog entries and docs. They found one fault, where two plans met: with `autoRedact`, the error of a missing file repeated a path value that the URL of the same line masks. They also found sentences that promised too much. [PR #977](https://github.com/PunGrumpy/logixlysia/pull/977) fixes both.

**Merge notes.** Every pull request merged by squash with the admin bypass the maintainer authorised for this run, once every other check was green on its final head. No human reviewed them first. `code/snyk` failed on every head with "Code test limit reached", a quota error, not a finding. #955, a docs pull request left open by a bot, was merged at the start.

### For the maintainer

- **The release pull request, #967, is open.** Merging it publishes to npm, so it was left alone.
- **`autoRedact` masks more than it did**: numbered and joined names, and names inside error text. `token0`, `session-1` and `invalidtoken` lose their value.
- **Some numbers and groups change**: `ai.tokensPerSecond` drops for reasoning models, city names from Cloudflare become readable, and a missing file is an `ERROR` line, or a `WARNING` from Bun 1.5, which answers 404 or 403.

### Deferred findings (vetted, not planned this round)

- **`store.pino.child({ u: new URL(…) })` throws with `autoRedact` when the URL is a top-level value**, and so do `pino.base` and a `mixin`; a `URL` deeper inside is printed as it is. `maskPinoKeys` runs only from the `logMethod` hook. The docs say so (444); the fix is to run those three through the same replacement.
- **Redacting a graph that shares objects is exponential.** An 18-level tree in which every level holds the next one twice takes about 8 s under `autoRedact`, on `main` too, because a shared object is walked once per path.
- **Newer provider key prefixes** are not in the list of API keys masked by shape. Each needs its format checked against the provider's own page first.
- **Values that are neither a JSON string nor a JSON number in error text** (`{"password":["abc"]}`, `{ password: 'abc' }`, `Key (token)=(abc) already exists.`) stay readable.
- **`?token=x\"` in JSON inside a string** loses its backslash, so the inner JSON no longer parses.
- **Fields of an error such as `fix` and `hint`** are checked like any other value, so `hint: 'password=abc'` stays readable. Its `message`, `stack`, `why`, `internal` and `detail` are read as error text.
- **`await app.stop()` can resolve before the last batch of an adapter lands**, on `main` before this set too. Not yet traced.
- **A URL password with a raw `/`, `?` or `#`** is masked only up to that character, or not at all.
- **A file returned inside `group()` or with `aot: false`** is still logged with the handler's status.

**Considered and rejected.** Splitting the test job in CI: coverage thresholds are per file, and CodeQL ends as late as the tests do. Leaving a `type: 'direct'` stream unread on Bun before 1.4: from JavaScript it looks like any other stream, so 446 documents it. Exempting a bare `parent.id` from the card check: it can be the parent of a comment or an order.

**Scope.** This pass covers the package, its docs and its workflows. Elysia 2 ran in CI and in a few local checks. Not covered: live ingestion by PostHog, Datadog, Sentry, Railway, Render or Cloudflare, a deployed serverless runtime, the docs UI and video rendering.

## December 2026 twenty-third pass (423-425): transport isolation, Sentry Issues and record time

Reproduced on Bun 1.3.14 at `2ea25225`. The three plans can run independently. The earlier request-reuse and late-write reports are covered by #947 and #928, respectively.

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [423](423-flush-configured-transports.md) | Wait only for the configured transports | P1 | S | None | DONE - verified on `improve/p23-423-flush` |
| [424](424-sentry-error-status.md) | Keep logged client errors out of Sentry Issues | P1 | S | None | DONE - verified on `improve/p23-424-sentry` |
| [425](425-record-time.md) | Snapshot the time before keeping or queuing a record | P2 | S | None | DONE - verified on `improve/p23-425-time` |

**Verification.** With a write held open on A, B flushed without reporting a shutdown timeout. Logging an `HttpError` with status 404 in an Elysia handler sent only a log to a stubbed Sentry endpoint, not an event. Changing a Date from 123 to 321 ms after logging left both the stored and the forwarded record at 123 ms.

**Considered and rejected.** Making the tracking bound per app would change the process memory limit. Inferring a response status on every handler log would change what other adapters receive. Neither is necessary.

**Scope.** This pass checks delivery and error handling in the package, not live vendor ingestion, deployment, the docs UI or video rendering.

## December 2026 twenty-second pass, set A (362–368, 380–389): Sentry queues and issue fields, Datadog `error.kind`, an invalid entry time, five `autoRedact` changes, a late flush, retention ties, startup messages, Android tablets, the docs for 6.20

Written on 2026-12-18 from a read-only audit at commit `ccd2e160`, run in four lanes: redaction, the adapters, the plugin core and output, and CI and docs. The maintainer asked for an audit against a sibling logging library, which by request is named only on the comparison and migration pages. This set uses the branches `improve/p22-*`. Set B, below, ran at the same time on `improve/p22b-*`. The plans 362–368 were first numbered 390–396 and were renumbered when set B's first pull request used 393.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [380](380-sentry-flush-waits-for-both-queues.md) | The Sentry transport with `issues: true` waits for both of its queues | P1 | S | — | DONE — [PR #918](https://github.com/PunGrumpy/logixlysia/pull/918) — squash-merged as `985e16cd` |
| [385](385-redact-names-outside-a-query.md) | `autoRedact` masks `name=value` secrets in a path parameter, a fragment and a form body | P1 | M | — | DONE — [PR #930](https://github.com/PunGrumpy/logixlysia/pull/930) — squash-merged as `3b0a9c4c` |
| [386](386-redact-reads-keys-joined-by-dots-and-brackets.md) | `autoRedact` checks the last part of a key joined by `.`, `[ ]` or `:` | P1 | S | — | DONE — [PR #934](https://github.com/PunGrumpy/logixlysia/pull/934) — squash-merged as `2073a1f3`; the plan's flat split, spaces included, was replaced after review |
| [362](362-retention-breaks-ties-by-rotation-order.md) | `maxFiles` keeps the newest archives when two were rotated in the same millisecond | P2 | S | — | DONE — [PR #920](https://github.com/PunGrumpy/logixlysia/pull/920) — squash-merged as `98fa2ba9` |
| [365](365-docs-catch-up-with-6-20.md) | The README, the AI page and the adapter option docs say what 6.20 does | P2 | S | — | DONE — [PR #929](https://github.com/PunGrumpy/logixlysia/pull/929) — squash-merged as `d27cfa99` |
| [367](367-flush-sends-what-a-slow-transport-logged.md) | `flushLogixlysia()` flushes again after a transport's pending `log()` settles | P2 | S | — | DONE — [PR #928](https://github.com/PunGrumpy/logixlysia/pull/928) — squash-merged as `77ebeacd` |
| [381](381-sentry-issues-carry-route-and-mechanism.md) | A Sentry issue carries the route as its transaction and says the error was handled | P2 | S | — | DONE — [PR #923](https://github.com/PunGrumpy/logixlysia/pull/923) — squash-merged as `a85d7285` |
| [382](382-datadog-errors-carry-error-kind.md) | A Datadog error record carries `error.kind` | P2 | S | — | DONE — [PR #922](https://github.com/PunGrumpy/logixlysia/pull/922) — squash-merged as `93c27254` |
| [383](383-redact-keeps-booleans-and-null.md) | `autoRedact` keeps a boolean or `null` under a sensitive key | P2 | S | — | DONE — [PR #919](https://github.com/PunGrumpy/logixlysia/pull/919) — squash-merged as `af54f541` |
| [384](384-redact-leaves-trace-ids-alone.md) | `autoRedact` does not mask a trace or span id that looks like a card number | P2 | S | — | REJECTED — superseded by set B's [PR #925](https://github.com/PunGrumpy/logixlysia/pull/925); the executor was stopped before it committed |
| [387](387-redact-survives-odd-errors-and-boxed-strings.md) | Redaction keeps the line when an error has an odd `message`, and reads a boxed string | P2 | S | 383 (same file) | DONE — [PR #937](https://github.com/PunGrumpy/logixlysia/pull/937) — squash-merged as `5a57f2b3` |
| [388](388-redact-knows-more-credential-names.md) | `autoRedact` masks `passphrase`, `cvc` and six more key names | P2 | S | 383 (same file) | DONE — [PR #935](https://github.com/PunGrumpy/logixlysia/pull/935) — squash-merged as `3d0cdf19`; `pwd`, `credentials` and `subscription_key` were dropped after review |
| [363](363-ws-test-waits-for-its-replies.md) | The WebSocket result tests wait for the replies they expect | P3 | S | — | DONE — [PR #927](https://github.com/PunGrumpy/logixlysia/pull/927) — squash-merged as `0d2e9bd4` |
| [364](364-remove-the-docs-redeploy-workflow.md) | The workflow that never redeploys the docs is removed | P3 | S | — | DONE — [PR #926](https://github.com/PunGrumpy/logixlysia/pull/926) — squash-merged as `425f5d1c` |
| [366](366-startup-errors-say-what-is-accepted.md) | A startup error about `logRotation` or `preset` names the option and what it accepts | P3 | S | — | DONE — [PR #931](https://github.com/PunGrumpy/logixlysia/pull/931) — squash-merged as `f8187802` |
| [368](368-android-tablets-are-tablets.md) | `userAgentEnricher` reports an Android tablet as a tablet | P3 | S | — | DONE — [PR #932](https://github.com/PunGrumpy/logixlysia/pull/932) — squash-merged as `554cd144` |
| [389](389-adapters-survive-an-invalid-time.md) | An entry with an invalid time does not fail the batch it shares | P3 | S | — | DONE — [PR #924](https://github.com/PunGrumpy/logixlysia/pull/924) — squash-merged as `0be0e2fa` |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

**Review record.** One executor per plan, each on its own branch and worktree, all Claude models. The advisor read every diff. A reviewer from a second vendor, Gemini 4 Neon run through Antigravity, read thirteen of the sixteen pull requests and ran inputs against each; the three with no change to `src/` (363, 364, 365) had only the advisor's read. It returned a defect on twelve of the thirteen, and every one was fixed in a new commit before the merge. Its quota ran out before the last round, so a separate Claude reviewer read the final heads of 385 and 387. That is weaker evidence than a second vendor's. CodeRabbit was over its review limit until the last pull request, #937, which it reviewed twice.

- **362.** The first test passed or failed by the order `readdir` returned. It now runs both creation orders.
- **366.** The first messages gave the wrong accepted values for `compression`, and suggested `maxFiles: '0'`.
- **367.** The second flush ran on every transport when any one had a `log()` pending. Pending calls are now tracked per transport, and only that transport is flushed again.
- **368.** An app's `Dalvik` user agent became a tablet. The rule now needs a `Mozilla/` user agent.
- **381.** With no matched route the transaction came from splitting the URL at `?`, which kept a fragment and userinfo. It is now the parsed pathname, and a URL that does not parse sends no transaction.
- **382.** A thrown value with no name got no `error.kind`. It is sent as `Error`.
- **383.** A getter under a sensitive key that returned `null` and then a secret leaked the secret, because an unchanged record is handed on uncopied and read again. A getter under a built-in sensitive name is now always masked.
- **385.** Four rounds. A path parameter value leaked past an encoded delimiter; the first-pair rule read a URL as a field name; path parameters were masked on one URL route out of four; and a value ended at `&`, which a path parameter may hold. The last round found that barring `/` from every name let `?config/db.password=…` through, which `main` masked; only a name after `#` or `;` is barred now. In plain text a path parameter's value still runs through a following `?`, so `/a;jsessionid=X?x=1` loses its query: an existing test expects that, and it masks more, not less.
- **386.** The plan's rule was wrong. Splitting on `.`, `[ ]`, `:` and spaces into one list of parts masked `k8s.secret.name`, `jwt.alg`, `cache.api.key` and keys written as sentences, and still missed `http.request.header.cookie`, `payment[cvv]` and `token[0]`. The merged rule checks the whole key as before, then the last part alone, ignoring a trailing index. `password.length` and `session.id` are kept.
- **387.** Three rounds. A boxed string with its own `Symbol.toStringTag` was written unmasked; a revoked Proxy and a Proxy with a throwing trap made `redact()` throw, as they do on the commit this set was planned at; a non-string `message` came out with extra quotes. The tag probe then made 20,000 tagged class instances take 357 ms where `main` took 22 ms, so a string box is now found by its own `length` property and no tag is read. A boxed number or boolean is walked as a record again, and JSON writes its value. CodeRabbit, back under its limit for this one pull request, then found that the text JSON writes for a non-string `message` was not scanned, that a Proxy around a string box was written one character per key, that the rebuild of such a box had no length cap, and that a string `name` was copied without a scan, as on `main`. All four are fixed.
- **388.** `pwd` is the working directory in process logs, `credentials` is Fetch's `include` or `same-origin`, and `subscriptionKey` is an ordinary pub/sub id, so all three were taken out. `Ocp-Apim-Subscription-Key` is masked as a whole name.
- **389.** The first version trusted `instanceof Date` and `getTime()`, so a Date from another realm lost its time, a `getTime` override could still fail the batch, and a Date changed after the call was read late. The time is now read with `Date.prototype.getTime.call` and copied.

**Merge notes.** Every pull request merged by squash with the admin bypass the maintainer authorised for this run, once every other check was green on its final head. No human reviewed any of them before they merged. `code/snyk` failed on every head with "Code test limit reached", a quota error, not a finding. From #930 on, the Vercel preview failed on the account's build rate limit; the docs build ran in `bun run check`. Branches that fell behind were updated by merging `main`, never by force push; three merges had a conflict in one paragraph of `configuration.mdx`, where both sides had added a sentence, and both sentences were kept. `redactString: card numbers > keeps every UUID in a seeded sample` timed out on the shared machine at a load average above 20, on branches that do not touch it and on `main`'s source; it passed in CI each time.

### For the maintainer

- **The release pull request, #921, is open.** Merging it publishes to npm, so it was left alone.
- **`autoRedact` masks more than it did**: joined keys by their last part, eight more key names, and pairs outside a query string. A dashboard that reads `user.token` or `/page;jsessionid=…` from logs will see `[REDACTED]` after the next release.

### Deferred findings (vetted, not planned this round)

- **An object `message` thrown from a handler is written unmasked at the top level.** `normalizeLoggedError` in `utils/error.ts` turns `{ code: 1, password: '…' }` into a JSON string before redaction, and no value pattern reads a key inside a string. The nested `error.message.password` is masked. Found by the executor of 387.
- **A getter that changes between reads** is read again without redaction when an earlier key of the same record was the one that changed. On `main` before this set too.
- **A `Date` with its own `toJSON` is handed on unwalked**, so what that method returns is not masked by key. On `main` before this set too.
- **A literal `#` inside a fragment value** ends the masked value: `#access_token=abc#def` keeps `#def`.
- **A single `name=value` with no separator** in plain text is not masked; only text that holds a `&` has its first pair read.
- **A URL with 10,000 path segments that hold `;`** takes about 390 ms to redact where `main` took 14 ms. The scan is linear.
- **One Sentry envelope item can pass the 1 MiB limit**, since the adapter bounds the batch by count.
- **A short outage costs the batch its retries.** The adapters have no hold between attempts beyond `Retry-After`.
- **The Sentry stack parser reads every line of a very long stack** before it stops at its frame limit.
- **A URL password that holds a raw `/`, `#` or `?`** is masked only up to that character.
- **`release.yml` runs the suite twice** before a publish, and a flaky test in the second run skips the publish.
- **Stackless errors of one type group into one Sentry issue.** A `fingerprint` from the route would split them.
- **`testing.ts` and the test transport read `details?.time ?? new Date()` unchecked.** 389 fixed the adapters only.
- **`pendingTransportWork` is one set for every plugin instance** in the process, so one app's flush waits for another's pending calls.
- **`toUnixNanos` for a date before 1970** was not checked.
- **An Android TV is reported as a tablet.**
- **A reused `Request` loses its second line**, and **the 26 advisories left in the lockfile**: both carried again.

### Findings considered and rejected

- **`auth`, `otp`, `pass` and `card` as sensitive key names.** Each is an ordinary field name far more often than a secret; an earlier pass decided the same.
- **`pwd` and `credentials` as sensitive key names.** See 388.
- **Splitting a key on spaces.** A key written as a sentence, such as `Invalid password`, is a counter's name, not a secret.

### Not audited this run

Real vendor backends, a real Vercel deployment, and `packages/video`. Local runs used Bun 1.4.4 on a loaded four-core machine while the pin is 1.3.14, so CI was the gate.

## December 2026 twenty-second pass, set B (390–401): trace ids, acronym key names, AI totals, the tail buffer, `waitUntil` on cut streams, redirects, timing tests, Datadog git tags, the bug report, the Bun pin

Written on 2026-12-18 from a read-only audit at commit `ccd2e160`, run in four lanes: the plugin core, the adapters and `ai.ts`, a comparison with the sibling logging library the maintainer named as the reference, and CI, dependencies and docs. That library is named only on the comparison and migration pages, by request. Other sessions got the same request at about the same time and took the numbers 362–368 and 380–389 on the branches `improve/p22-*`; they record themselves in their own sections. This set uses 390–401 and `improve/p22b-*`. Nobody pushed to another set's branch, and nothing was force-pushed.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [390](390-trace-and-span-ids-are-not-masked-as-cards.md) | `autoRedact` leaves trace and span ids alone | P1 | S | — | DONE — [PR #925](https://github.com/PunGrumpy/logixlysia/pull/925) — squash-merged as `3ab97a94` |
| [391](391-secret-keys-with-acronyms-or-dots-are-masked.md) | `autoRedact` masks `DBPassword` and `JWTSecret` like `dbPassword` | P1 | S | — | DONE — [PR #943](https://github.com/PunGrumpy/logixlysia/pull/943) — squash-merged as `1bda1abf`; the dotted names went to the other set's [PR #934](https://github.com/PunGrumpy/logixlysia/pull/934) |
| [392](392-ai-totals-outside-a-request-do-not-grow.md) | AI calls outside a request do not pile up in memory | P1 | S | — | DONE — [PR #933](https://github.com/PunGrumpy/logixlysia/pull/933) — squash-merged as `658cbc70` |
| [393](393-a-full-tail-buffer-copies-nothing.md) | Once a request's tail buffer is full, more lines cost nothing | P2 | S | — | DONE — [PR #917](https://github.com/PunGrumpy/logixlysia/pull/917) — squash-merged as `3efeaa53` |
| [394](394-a-cut-or-late-stream-still-hands-its-flush-to-wait-until.md) | A stream the client cuts, or that logs after its access line, still hands its flush to `waitUntil` | P2 | M | — | DONE — [PR #941](https://github.com/PunGrumpy/logixlysia/pull/941) — squash-merged as `4315d4f9` |
| [395](395-a-redirect-fails-at-once.md) | An adapter endpoint that redirects fails at once and says so | P3 | S | — | DONE — [PR #936](https://github.com/PunGrumpy/logixlysia/pull/936) — squash-merged as `db731e97`; the JSDoc step was dropped, the other set's [PR #929](https://github.com/PunGrumpy/logixlysia/pull/929) covers it |
| [396](396-timing-tests-measure-the-child-not-the-runner.md) | Two timing tests stop failing on a busy machine | P2 | S | — | DONE — [PR #942](https://github.com/PunGrumpy/logixlysia/pull/942) — squash-merged as `01c5f92e` |
| [397](397-count-retention-keeps-the-newest-on-a-tie.md) | Count retention keeps the newest rotated files when two have the same timestamp | P2 | S | — | REJECTED — superseded by the other set's [PR #920](https://github.com/PunGrumpy/logixlysia/pull/920); the executor was stopped before it committed |
| [398](398-datadog-logs-carry-git-tags-and-error-kind.md) | Datadog logs carry the commit and repository | P3 | S | — | DONE — [PR #940](https://github.com/PunGrumpy/logixlysia/pull/940) — squash-merged as `7c128b5a`; the `error.kind` half was dropped, the other set's [PR #922](https://github.com/PunGrumpy/logixlysia/pull/922) covers it |
| [399](399-sentry-issues-say-they-were-handled.md) | A Sentry issue opened by the adapter carries an exception mechanism | P3 | S | — | REJECTED — superseded by the other set's [PR #923](https://github.com/PunGrumpy/logixlysia/pull/923); never executed |
| [400](400-bug-report-asks-for-the-runtime.md) | The bug report template asks for the runtime, not the browser | P3 | S | — | DONE — [PR #938](https://github.com/PunGrumpy/logixlysia/pull/938) — squash-merged as `92c77570` |
| [401](401-check-says-when-bun-is-not-the-pinned-version.md) | `bun run check` says when it runs on a Bun other than the pinned one | P3 | S | — | DONE — [PR #939](https://github.com/PunGrumpy/logixlysia/pull/939) — squash-merged as `31333097` |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

**Review record.** One executor per plan, each on its own branch and worktree, all Claude models. The advisor read every diff. A reviewer from a second vendor, GPT-6 Sol run through Devin, read every change to `src/`; the three changes with none (396, 400, 401) had only the advisor's read. The second vendor returned findings on four of the seven changes it read, and most of them came with a probe that reproduced the fault.

- **390.** The first version kept a bare card-shaped id under `traceparent`, and did not accept `traceParent` or `trace_parent`. Both were fixed before merge.
- **391.** The acronym split read `PASSWord` as `pass-word`, so three names `main` masked came out in clear, and a `redactKeys` entry `DBHost` stopped matching `dbhost`. A name is now read both ways. The executor's first comparison with `main` reported nothing lost over 4,565 names because it had no spelling of that shape; with such spellings added it found 286, and none after the fix. The plan's rule for dotted names would have masked `k8s.secret.name`, so that half was left to #934.
- **394.** Three review rounds. Reading `waitUntil` once when the record opens lost it for a record opened before the platform's context existed, and gave a reused `Request` the earlier invocation's function. The plugin now keeps the function seen where the request enters and looks one up at the hand-off only when it saw none. A transport that logs from its own flush is bounded: a line written while a handed-off flush runs gets no flush, and one written later by what that flush started gets one more at most. The cut-stream fix needs `waitUntil` left unset on Vercel, because the function `@vercel/functions` 3.13.0 exports reads the request's context when it is called; CodeRabbit raised this and the docs now say it. Checked against a stub of Vercel's request context and a real client disconnect on `Bun.serve`, not on a deployment.
- **395.** `redirect: 'manual'` returns the 3xx itself on Bun 1.3.14, Bun 1.4.5 and Node 24. The reviewer noted that a 304 is also reported as a redirect; a log endpoint does not answer a POST with 304, so the wording stayed.
- **396.** Before the change, 6 of 10 loaded runs of `shared.test.ts` failed, 9 of the failures on an `elapsedMs` bound. After it none failed on that bound, at a lower load, so the two are not like for like. The Datadog test now counts whole-record serializations: 3 today, 7,803 with the old per-field trim.
- **398.** The first version let a token through in a URL without a scheme, let a comma in a value add tags, and replaced a record's own `ddtags`. All three were fixed, then a second round kept the SSH user `git`, dropped a URL that is only credentials, and stopped a second `git.commit.sha`. Not checked against a Datadog account; the adapter sends the repository URL with its scheme, and Datadog's examples write it without one.

**Merge notes.** Every pull request merged by squash with the admin bypass the maintainer authorised for this run, once lint, typecheck, the suite, the Elysia `rc` and `next` suites, the Node 22 job and CodeQL were green on its final head. No human reviewed any of them before they merged. `code/snyk` failed on every head with "Code test limit reached", a quota error, not a finding. `security/snyk` failed on #939, which changes one script line in the root `package.json` and no dependency; its report needs a login and was not read. From #940 on, the Vercel preview was refused by the project's limit of 100 deployments a day. CodeRabbit reviewed #941 once and had reached its review limit on the rest, and Capy was out of credits. A branch that fell behind a change to its own files merged `main` in and ran its tests again before it merged. The squash subject of #936 is not the pull request's title, by a slip; the content is the same.

### For the maintainer

- **The release pull request, #921, is open.** Merging it publishes to npm, so it was left alone.
- **Pull requests to the docs deploy on every push**, and this pass used up the day's 100 Vercel deployments. Skipping the preview when nothing under `apps/docs` changes would keep the quota for pages that changed. It is a project setting, so it was not planned.
- **The pin is Bun 1.3.14 and this machine runs 1.4.5.** 401 makes `bun run check` say so. Moving the pin is the maintainer's call.

### Deferred findings (vetted, not planned this round)

- **A reused `Request` loses its second line.** Carried again. 394 leaves it as it is on `main` and adds no hand-off for the second handling.
- **`log.error(new HttpError(404))` may open a Sentry issue.** It writes `ERROR` with the status on the error object only, and the adapter's issue rule reads `meta.status`. An executor saw this while working on 398 and did not test it.
- **Four exit tests can still fail under load on what they print**, not on timing: a job loop run from a `beforeExit` listener, a deadline round's leftover sent on the timer, a line logged after the queue emptied, and a batch waiting to retry at exit.
- **A fork started from inside a stream body** looks its own `waitUntil` up where it runs, so it can miss the request's.
- **A long-lived custom logger passed to the AI middleware** can still grow its per-call lists. 392 fixes the two scopes the plugin owns.
- **The cost of the IBAN scan on long strings** was not measured.
- **Rows on the comparison and migration pages go stale** at the compared library's next release: its CLI's SvelteKit support, its Sentry `metrics` option and its include and exclude layers.
- **Sentry trace metrics.** Whether the adapter should send them needs a spike first.

### Findings considered and rejected

- **Renaming the migration page's slug and the benchmark's names.** They name the compared library on purpose.
- **A docs example for `waitUntil` that runs as written.** The example declares the function, as the other pages do for a value the reader supplies; the blocks are type-checked, not run.
- **A hand-written tag with a comma in `tags`.** Only `git.commit.sha` and `git.repository_url` are checked; other keys are sent as written, as before.

### Not audited this run

Real vendor backends, a real Vercel deployment, and a full local run on the pinned Bun 1.3.14: local runs used 1.4.5 on a loaded two-core machine, so CI was the gate.

## December 2026 twenty-second pass, set C (420-422): delivery, request reuse and memory retention

Audited at `ccd2e160` on 2026-12-18. All three findings reproduced locally. The plans are independent.

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [420](420-flush-late-writes.md) | Drain late asynchronous writes | P1 | M | None | DONE - independently merged in [PR #928](https://github.com/PunGrumpy/logixlysia/pull/928) as `77ebeacd` |
| [421](421-request-reuse.md) | Log successive dispatches of a completed Request | P1 | M | None | DONE - [PR #947](https://github.com/PunGrumpy/logixlysia/pull/947) |
| [422](422-memory-eviction.md) | Evict a memory record without copying the buffer | P2 | S | None | DONE - [PR #946](https://github.com/PunGrumpy/logixlysia/pull/946) |

**Verification.** A transport that releases its pending write from `flush()` sent the record exactly once; its synchronous sibling flushed once. Reusing a Request no longer loses the second line or the matched route on a later plugin instance. A 503 no longer rescues the next visit's 200 from sampling. The memory transport retained the newest records in order at seven capacities, including one and `Number.MAX_SAFE_INTEGER`.

**Considered and rejected.** Waiting for all writes before starting any flush can deadlock a transport whose flush releases a write. Reopening a closed request on every lookup would also reopen it for late hooks. Adding a second memory transport would duplicate the testing API.

**Scope.** This pass covers the request and delivery paths and testing transport. It does not cover overlapping uses of one Request, live vendor backends, the docs UI or a deployed serverless runtime.

## December 2026 twenty-first pass, set A (350–361): card networks, Datadog trimming, OTLP retries, exit tests, advisories, the first write's `maxSize`, streamed responses in tests, `waitUntil` on Vercel, AI tool runs, IBANs

Written on 2026-12-17 from a read-only audit at commit `e0fb5114`. The maintainer asked for an audit against a sibling logging library, which by request is named only on the comparison and migration pages. This set uses the branches `improve/p21-*`. Set B, below, ran at the same time.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [350](350-cards-from-more-networks-are-masked.md) | `autoRedact` masks Maestro, Mir, RuPay, Verve, Elo and Troy cards again | P1 | S | — | DONE — [PR #895](https://github.com/PunGrumpy/logixlysia/pull/895) — squash-merged as `f46a8f03` |
| [351](351-datadog-trims-a-wide-record-in-one-pass.md) | A wide Datadog record is trimmed in one pass, not one field at a time | P1 | S | — | DONE — [PR #896](https://github.com/PunGrumpy/logixlysia/pull/896) — squash-merged as `7c236e45` |
| [352](352-otlp-retries-what-its-spec-allows.md) | The OTLP adapters retry only the statuses the OTLP specification allows | P2 | S | — | DONE — [PR #905](https://github.com/PunGrumpy/logixlysia/pull/905) — squash-merged as `49ed31b6` |
| [353](353-exit-tests-assert-the-bound-they-document.md) | The exit tests assert the documented bound, not an exact number of rounds | P2 | S | — | DONE — [PR #906](https://github.com/PunGrumpy/logixlysia/pull/906) — squash-merged as `9a13e30a` |
| [354](354-lockfile-takes-the-new-advisory-fixes.md) | The lockfile takes the advisory fixes that need no major upgrade | P1 | S | — | DONE — [PR #897](https://github.com/PunGrumpy/logixlysia/pull/897) — squash-merged as `f4edd51f` |
| [355](355-only-a-release-skips-the-changeset-check.md) | Only a release commit skips the changeset check | P2 | S | — | REJECTED — superseded by set B's [PR #902](https://github.com/PunGrumpy/logixlysia/pull/902); this set's own #907 was closed |
| [356](356-a-dotted-redact-key-says-what-it-does.md) | A dotted `redactKeys` entry warns that it does not mask the plugin's lines | P2 | S | — | REJECTED — superseded by set B's [PR #900](https://github.com/PunGrumpy/logixlysia/pull/900); never executed |
| [357](357-first-write-respects-max-size.md) | The first write to an existing log file respects `maxSize` | P3 | S | — | DONE — [PR #908](https://github.com/PunGrumpy/logixlysia/pull/908) — squash-merged as `da62c175` |
| [358](358-docs-cover-the-stream-hold-in-tests.md) | The testing docs say a streamed response logs when its body is read, and the skill covers 6.19 | P2 | S | — | DONE — [PR #912](https://github.com/PunGrumpy/logixlysia/pull/912) — squash-merged as `e13b63a8` |
| [359](359-vercel-wait-until-is-found-on-its-own.md) | On Vercel the plugin finds the request's `waitUntil` by itself | P2 | S | — | DONE — [PR #913](https://github.com/PunGrumpy/logixlysia/pull/913) — squash-merged as `63f1dba9` |
| [360](360-ai-lines-carry-tool-timing-and-embeddings.md) | AI lines carry each tool's duration and outcome, and embedding tokens | P3 | M | — | DONE — [PR #914](https://github.com/PunGrumpy/logixlysia/pull/914) — squash-merged as `6c8b7945` |
| [361](361-ibans-are-masked-when-their-check-digits-hold.md) | `autoRedact` masks an IBAN whose length and check digits are right | P3 | S | 350 (same file) | DONE — [PR #915](https://github.com/PunGrumpy/logixlysia/pull/915) — squash-merged as `940a709c` |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

**Review record.** One executor per plan, each on its own branch and worktree. An independent reviewer read every code change except 354, and the advisor read every diff. Executors and reviewers were all Claude models, so their agreement is weaker evidence than a second vendor's.

- **350.** CodeRabbit found the Maestro and Elo ranges too narrow. Maestro now covers `50`, `56`–`59`, `63` and `67`. Wider ranges mask a few more 18-digit ids that pass the Luhn check, and that is the safer way to be wrong.
- **351.** A reviewer reported that fields set to `undefined` made the trim drop too much. A fix went in and came out again: the snapshot drops such fields before the adapter sees them, so the test could not fail without the fix.
- **354.** 37 advisories became 26, none critical. The rest need a major version or a nested override, which Bun 1.3.14 does not support.
- **359.** The plan offered `waitUntil: () => {}` as a way to keep large batches. It does not work, because the flush starts before the call, so the docs offer no opt-out. The tests stub Vercel's request context; nobody ran this on a real deployment. Each request's flush also sends during a `Retry-After` hold, as it does with a `waitUntil` you pass: waiting for a later timer would lose the lines when the function freezes.
- **360.** With the AI SDK's `recordOutputs: false`, a failed tool was logged with the error message `undefined`. Such a tool now has no `error`. CodeRabbit found that a thrown value with no text form lost the whole tool record; it is kept now.
- **361.** SWIFT's site refuses automated downloads, so the country lengths come from a copy generated from release 101 of its registry, checked against a second table. An IBAN split by hyphens, tabs or line breaks is not masked.

**Merge notes.** Every pull request merged by squash with the admin bypass the maintainer authorised for this run, once every other check was green on its final head. `code/snyk` failed on every head with "Code test limit reached", a quota error, not a finding. `security/snyk` also failed on #897. It scans the whole dependency tree, where 26 advisories remain. The preview publish of #895 failed once on pkg.pr.new's server and passed on a rerun. GitHub's merge endpoint answered 500 for #915 for about ten minutes; the same head merged later.

### For the maintainer

- **The release pull request, #904, is open.** Merging it publishes to npm, so it was left alone.
- **Its workflows wait for an approval** because `GITHUB_TOKEN` opens it. A GitHub App token would remove that step.

### Deferred findings (vetted, not planned this round)

- **A reused `Request` loses its second line.** Carried from the twentieth pass, still MED risk.
- **The 26 advisories left in the lockfile.** Look again when the pinned Bun supports nested overrides.
- **A flush can miss an entry that a custom transport buffers late.** `flushTransports` calls `flush()` while an async `log()` is still running, then waits for the `log()` without flushing again. CodeRabbit raised it on #913; the code is older than that change. The built-in adapters buffer at once.
- **`docs-redeploy.yml` does the same work as the `deploy-docs` job in `release.yml`**, and never runs for a release made with `GITHUB_TOKEN`.
- **Three statements on the comparison page go stale** when the compared library releases what is on its main branch: its number of adapters, its `getLogger()` outside a request, and 5xx responses kept on discard.
- **`a wrapped hook that returns a string replies` in `wrap-ws-results.test.ts` failed once** in a full local run, with no reply received. It passed alone and in the rerun.

### Findings considered and rejected

- **A `data` field on `HttpError`.** Nobody has asked for it.
- **A built-in phone number pattern.** A run of digits cannot be told from an id.

### Not audited this run

Real vendor backends and a real Vercel deployment.

## December 2026 twenty-first pass, set B (370–379): Docker, the stop handler, failure lines, dotted `redactKeys`, CI limits, the changeset check, video fonts

Written on 2026-12-17 from a read-only audit at commit `e0fb5114`. The maintainer asked for an audit with [react-doctor](https://github.com/millionco/react-doctor) as the reference and Docker's official documentation as the source for anything about Docker. Two sessions got the request at about the same time. The other one uses 350–369 and the branches `improve/p21-*`, and records itself in its own section. This one uses 370–379 and `improve/p21b-*`. The plans for 371 (more card networks) and 378 (lockfile advisories) were dropped because the other session's #895 and #897 cover them.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [370](370-stop-handler-ends-open-connections.md) | The documented stop handler still flushes when a stream or WebSocket is open | P1 | S | — | DONE — [PR #898](https://github.com/PunGrumpy/logixlysia/pull/898) — squash-merged as `b04e40ba` |
| [372](372-failure-lines-skip-the-minified-source.md) | A failure line on stderr holds the message, not 1 KB of minified source | P2 | S | — | DONE — [PR #899](https://github.com/PunGrumpy/logixlysia/pull/899) — squash-merged as `a570be18` |
| [373](373-a-dotted-redact-key-says-it-is-not-a-path.md) | A `redactKeys` entry written as a path says so at startup | P2 | S | — | DONE — [PR #900](https://github.com/PunGrumpy/logixlysia/pull/900) — squash-merged as `671014dd` |
| [374](374-a-docker-page.md) | The docs have a page on running in Docker, checked against a real container | P2 | M | 370 | DONE — [PR #909](https://github.com/PunGrumpy/logixlysia/pull/909) — squash-merged as `d84e8f64` |
| [375](375-ci-stops-a-real-container.md) | CI installs the packed package in a container and stops it with a stream open | P2 | M | 370, 376 | DONE — [PR #910](https://github.com/PunGrumpy/logixlysia/pull/910) — squash-merged as `e4afa578` |
| [376](376-every-job-has-a-time-limit.md) | Every CI job has a time limit | P2 | S | — | DONE — [PR #901](https://github.com/PunGrumpy/logixlysia/pull/901) — squash-merged as `53fce398` |
| [377](377-only-a-release-skips-the-changeset-check.md) | Only a version bump counts as a release in the changeset check | P2 | S | — | DONE — [PR #902](https://github.com/PunGrumpy/logixlysia/pull/902) — squash-merged as `1c92e534` |
| [379](379-video-fonts-hold-the-render-once.md) | The video's font loader takes its render hold in a layout effect | P3 | S | — | DONE — [PR #903](https://github.com/PunGrumpy/logixlysia/pull/903) — squash-merged as `2e1a0a33` |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

The plan files are kept as they were handed out, except 370, 374 and 375, which were corrected after CI showed what Bun 1.3 does.

**Review record.** One executor per plan, each on its own branch and worktree, at most two at a time. The advisor read every diff before pushing it. No independent reviewer ran, and CodeRabbit was out of its free reviews.

- **370.** The first version passed on Bun 1.4.4 and hung on 1.3.14, the version this repository pins. There `app.stop(true)` never resolves while a stream is open, so the forced stop has a limit of its own. Bun 1.3 also writes no access line for a stream that is cut this way. The test then failed on Elysia 2.0.0-beta.32, which reports no route for a static path. It now reads the request's path.
- **372.** Bun 1.3 names a refused connection `ConnectionRefused` and Bun 1.4 `ECONNREFUSED`. The test accepts both.
- **373.** Only an entry that starts with `context.`, `request.` or `error.` warns. A flattened key such as `user.email` works and stays quiet. The squash message of `671014dd` is wrong on this: it gives `user.token` as an example and says the warning points to another option. The warning names the key to use.
- **374.** The sentence that PID 1 ignores a signal with the default action is under `#attach` in Docker's reference, not `#init`. `docs.json` lists every page, so it changed too.
- **375.** With the handler reduced to a bare `app.stop()` the job fails with exit code 137, and with `pino` removed from the packed `dependencies` it fails to start. Neither change was committed.
- **379.** The plan's first form, `useState`, broke a lint rule. `useLayoutEffect` is what Remotion's own `Img` uses.

**Merge notes.** Every pull request merged by squash with the admin bypass the maintainer authorised for this run, once every other check was green on its final head. `code/snyk` failed on every head with "Code test limit reached", a quota error, not a finding. `security/snyk` also failed on #910. It scans the whole dependency tree when a `package.json` changes, and that pull request adds one script and no dependency. The preview publish of #901 failed once on pkg.pr.new's server and passed on a rerun.

### Deferred findings (vetted, not planned this round)

- **The OTLP adapters retry statuses the specification does not list**, such as 500. Three requests at most. Left to the other session, which opened #905.
- **The file sink can overshoot `maxSize` once on first open.** Carried from the twentieth pass; the other session opened #908.
- **A reused `Request` loses its second line.** Carried from the twentieth pass, still MED risk.
- **`an onDropped that logs to the same adapter` in `shared.test.ts` failed once on CI** with one entry more than expected. It passed 12 local runs, so there is no cause to plan against yet.

### Findings considered and rejected

- **The file sink's backlog grows without a limit while the disk is slower than the app.** It took 800,000 lines in one burst to show, and the sink drained and released the memory.
- **react-doctor as a CI check here.** The React code is the docs site's components and the video. A scan by hand is enough.
- **`js-set-map-lookups` in `apps/docs/scripts/pages.ts`**: a lookup in a list of a few dozen pages, once per build.

### Not audited this run

Real vendor backends, Kubernetes, and base images other than `oven/bun` slim. The Docker timings come from one shared machine.

## December 2026 twentieth pass, set A (290–297): card numbers, a body that fails to parse, `redactKeys` mistakes, `mergeContext(null)`, a body-less `HttpError`, boxed values, one process per log file, job names

Written on 2026-12-15 from a read-only audit of the plugin core at commit `612274d`. The maintainer sent the same request to three sessions on this machine, and they split the work by area. Set A (this section, plans 290–297, branches `improve/p20a-*`) took the plugin core: the plugin entry, config, context, logger, output, sampling, utils, errors and enrichers. Set B (plans 310–329) took the adapters, `ai.ts`, `desertant.ts`, `testing.ts`, OpenTelemetry and the direction lane. Set C (plans 330–349) took CI, scripts, test infrastructure, dependencies and the docs site. A finding outside a set's area went to the owning session with its evidence. Each set records itself in its own section from its own docs pull request. Nobody pushed to another set's branch, and nothing was force-pushed. The sibling logging library the maintainer named as the reference is named only on the comparison and migration pages, by request.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [290](290-cards-not-ids-timestamps-or-uuids.md) | `autoRedact` masks card numbers, not numeric ids, millisecond timestamps or UUIDs | P1 | S | — | DONE — [PR #857](https://github.com/PunGrumpy/logixlysia/pull/857) — squash-merged as `7c69e8f` |
| [291](291-a-parse-error-does-not-log-the-body.md) | A request body that fails to parse is not copied into the error line | P1 | S | — | DONE — [PR #855](https://github.com/PunGrumpy/logixlysia/pull/855) — squash-merged as `0a05bfb`; narrowed in review, see below |
| [292](292-redact-keys-fail-loudly.md) | A `redactKeys` entry that cannot work says so, instead of crashing or doing nothing | P1 | S | 290 (same file) | DONE — [PR #865](https://github.com/PunGrumpy/logixlysia/pull/865) — squash-merged as `484232a` |
| [293](293-merge-context-ignores-a-non-object.md) | `log.mergeContext(null)` is ignored instead of failing the request | P2 | S | — | DONE — [PR #858](https://github.com/PunGrumpy/logixlysia/pull/858) — squash-merged as `7e59732` |
| [294](294-http-error-body-names-the-status-sent.md) | An `HttpError` with a body-less status says 500 in the body it sends as 500 | P3 | S | — | DONE — [PR #859](https://github.com/PunGrumpy/logixlysia/pull/859) — squash-merged as `230a07c` |
| [295](295-a-boxed-value-prints-as-json-prints-it.md) | A boxed string or number prints the same way next to an `Error` as alone | P3 | S | — | DONE — [PR #862](https://github.com/PunGrumpy/logixlysia/pull/862) — squash-merged as `2103748` |
| [296](296-one-process-per-log-file.md) | The docs say each process needs its own log file | P2 | S | — | DONE — [PR #863](https://github.com/PunGrumpy/logixlysia/pull/863) — squash-merged as `2dfade6` |
| [297](297-job-and-fork-names-are-written-as-given.md) | A job or fork name is written as given, not rewritten as a URL path | P2 | S | — | DONE — [PR #872](https://github.com/PunGrumpy/logixlysia/pull/872) — squash-merged as `e679864` |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

The plan files are kept as they were handed out.

**Review record.** One executor per plan, each on its own branch and worktree, at most two at a time on a shared machine. Each executor that changed `src/` proved its new tests fail on `main`'s source and pass on the branch. The advisor read every diff before pushing it. No independent reviewer ran. CodeRabbit reviewed #855 (no actionable comments) and hit its review limit on every other pull request.

- **290.** The audit found UUIDs; set B's core lane found the larger case, numeric ids and millisecond timestamps (about one in ten passed Luhn). The plan took both. A window now needs a listed network's prefix and length, and UUIDs are skipped. Three table rows used Luhn-valid numbers with no network prefix and now use a listed network's number. A card from an unlisted network (UATP, prefix `1`) is no longer masked.
- **291.** The first version shortened the cause of every 4xx error. The advisor sent it back: a `defineErrors` 402 that wraps a payment error attaches its cause on purpose. The merged rule covers parse errors only. Then "Test on Elysia rc" and "next" failed. Elysia 2's `ParseError` sets `code: 'parse'`, lower case, and 1.x sets `'PARSE'`, so the check ignores case.
- **292.** pino's path parser has no escapes, so the plan's `JSON.stringify` quoting either threw or silently matched nothing. A key is bracketed with the quote it does not hold. A key pino cannot express gets no pino path, and the plugin's own key masking covers it. `redactKeys` without `autoRedact` warns instead of throwing, because one shared list under `preset: isProd ? 'prod' : 'dev'` is common.
- **293.** All crashing paths, enrichers included, went through the store's `mergeContext`, so one guard covers them.
- **295.** The plan's fallback for a throwing override wrote the box's characters one by one. The throw goes to the replacer's existing catch, so the value becomes `[Unserializable]`.
- **296.** The executor confirmed the claim in `file-sink.ts` and `rotation-manager.ts` and narrowed it. Without `compress`, the other processes' lines land in the renamed file rather than being lost.
- **297.** The adapters' default message body and the memory transport re-parsed `request.url`, so they needed the fix too (two lines in set B's `adapters/shared.ts`, announced to set B). `logFilter` path rules still skip jobs, as documented, and the changeset says so.

**Merge notes.** Every pull request merged by squash with the admin bypass the maintainer authorised for this run, once lint, typecheck, the suite, the Elysia `rc` and `next` suites, the Node 22 job and CodeQL were green on its final head. No human reviewed any of them before they merged.

- `code/snyk` failed on every head with "Code test limit reached", a quota error, not a finding.
- Capy was out of credits on every pull request.

### Deferred findings (vetted, not planned this round)

- **A `Request` object reused across dispatches is timed and closed by its first dispatch.** `requestStarts` (`src/index.ts:106`) is shared by every instance and keyed by the `Request`, and `finishRequest` returns at once for a closed record (`:794`). An outer app that waits 300 ms and forwards the same `Request` to another app's `handle()` logs the inner line as 307 ms. With one plugin instance on both apps, the outer line is lost. `app.handle(req)` twice with one `Request` logs nothing the second time. M, MED risk: this multi-instance code took four review rounds in plan 152, and set B's streamed-response plan edits the same function.
- **A dotted `redactKeys` entry** (`'context.userId'`) masks `store.pino`, where it is a pino path, but not the plugin's own lines, which compare one key at a time. Carried from the nineteenth pass. S–M.
- **The file sink can overshoot `maxSize` once on first open.** Set B's lane judged it low impact. S.
- **Several processes rotating one file** lose lines with `compress: true`. 296 documents the limit. A fix needs a cross-process lock or a single writer.

### Findings considered and rejected

- **Throwing when `redactKeys` is set without `autoRedact`**, as `redactPatterns` does: it would break a config that shares one list between a `dev` and a `prod` preset. 292 warns instead.
- **Cutting every 4xx cause to its name** (291's first version): it hides causes apps attach on purpose.
- **`redactKeys: ['*']` masks every top-level value on `store.pino`**, because pino reads `*` as a wildcard. It does what the entry asks.
- The core lanes also re-checked the nineteenth pass's `snapshotMeta` and `useLogger()` in `onAfterResponse` items. Neither is reachable through the plugin on the versions installed here; see set B's section.

### Not audited this run

The adapters, CI and docs site (sets B and C); Elysia 2 except through CI; real vendor backends. Every timing in this section comes from a shared machine running three sessions.

## December 2026 twentieth pass, set B (310–320): `Retry-After` holds, exit rounds, drops during a hold, Sentry stack lines, PostHog uuids and session ids, Datadog's 1 MB limit, OTLP gzip, a per-call AI logger, returned event streams, the real OpenTelemetry API, masked user ids

Written on 2026-12-15 from a read-only audit at commit `612274d`, run in four lanes: the plugin core, the adapters, tests, CI and docs, and direction against the sibling logging library the maintainer named as the reference. This is set B of the three sessions described in set A's section above, on branches `improve/p20b-*`. Set B took the adapters and transports, `ai.ts`, OpenTelemetry and the direction lane, with plans 310–329; it used 310–320. Its core lane's findings went to set A, except the masked user id the nineteenth pass deferred, which 320 fixes in the adapters. Its tests, CI and docs findings and three errors on the comparison pages went to set C. Set A's direction auditor sent set B four leads, DIR-01 to DIR-04. The advisor re-ran each audit repro on `HEAD` before writing its plan. At most two executors ran at once, on a machine with 4 cores and 7 GB shared by the three sessions. The sibling logging library is named only on the comparison and migration pages, by request.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [310](310-only-a-request-sent-after-a-retry-after-lifts-its-hold.md) | Only a request sent after a `Retry-After` lifts the hold it set | P1 | S | — | DONE — [PR #866](https://github.com/PunGrumpy/logixlysia/pull/866) — squash-merged as `f5046b1` |
| [311](311-no-send-starts-after-an-exit-round-runs-out.md) | No send starts after an exit round has run out of time | P1 | S | 310 (same file) | DONE — [PR #880](https://github.com/PunGrumpy/logixlysia/pull/880) — squash-merged as `0c8437e`; one step added from set C, see below |
| [312](312-drops-during-a-hold-reach-onerror-at-once.md) | Entries dropped while nothing is in flight reach `onError` when they are dropped | P2 | S | 311 (same file) | DONE — [PR #888](https://github.com/PunGrumpy/logixlysia/pull/888) — squash-merged as `271c3e4`; missed in scheduling, run last |
| [313](313-sentry-reads-at-most-fifty-short-stack-lines.md) | The Sentry Issues stack parser skips long lines and keeps at most 50 frames | P2 | S | — | DONE — [PR #864](https://github.com/PunGrumpy/logixlysia/pull/864) — squash-merged as `1a802b5` |
| [314](314-posthog-events-carry-a-uuid-and-the-session-id.md) | PostHog events carry a `uuid` that survives a retry, and the request's session id | P2 | S | — | DONE — [PR #869](https://github.com/PunGrumpy/logixlysia/pull/869) — squash-merged as `2cb8029` |
| [315](315-datadog-records-stay-under-the-one-megabyte-limit.md) | A Datadog record over 1 MB is trimmed to fit, and the trim is reported | P3 | S | — | DONE — [PR #870](https://github.com/PunGrumpy/logixlysia/pull/870) — squash-merged as `708c703` |
| [316](316-otlp-adapter-can-gzip-its-requests.md) | The OTLP adapter can gzip its requests, from an option or the standard environment variables | P3 | S | — | DONE — [PR #875](https://github.com/PunGrumpy/logixlysia/pull/875) — squash-merged as `2b631c0` |
| [317](317-ai-middleware-resolves-its-logger-per-call.md) | `aiMiddleware` takes a function that returns the logger, so a model built once logs into each request | P3 | S–M | — | DONE — [PR #885](https://github.com/PunGrumpy/logixlysia/pull/885) — squash-merged as `648969c` |
| [318](318-a-returned-event-stream-is-logged-when-it-ends.md) | A returned event stream (SSE, NDJSON, AI UI message stream) is logged when its body ends | P3 | M | — | DONE — [PR #876](https://github.com/PunGrumpy/logixlysia/pull/876) — squash-merged as `45504a8` |
| [319](319-otel-is-tested-against-the-real-api.md) | The OpenTelemetry integration is tested against the real `@opentelemetry/api` | P3 | S | — | DONE — [PR #886](https://github.com/PunGrumpy/logixlysia/pull/886) — squash-merged as `6dfc1bd`; the stand-in tracing app failed on Elysia 2 in CI and was fixed in a second round |
| [320](320-a-masked-user-id-is-not-sent-as-a-user.md) | A masked user id is not sent to any backend as a user | P2 | S | — | DONE — [PR #881](https://github.com/PunGrumpy/logixlysia/pull/881) — squash-merged as `58540a1` |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

The plan files are kept as they were handed out. Where the merged change differs from its plan, the review record says how.

**Review record.** One executor per plan, each on its own branch and worktree under the same parent folder. Each executor proved its new tests fail on `main`'s source and pass on the branch. The advisor read every diff before pushing it. No independent reviewer ran. CodeRabbit had reached its free review limit and Capy was out of credits, so neither reviewed any of set B's pull requests.

- **310.** Each batch now carries a `holdsAtAttempt` counter, checked against the adapter's `holdsBegun`, so a request already in flight when the `429` arrived no longer lifts the hold. An existing test asserted the old rule and was rewritten.
- **311.** A send could start after the exit budget ran out on three paths: a timer drain, a `log()` that filled a batch, and a refill after a request the exit had given up on. The third is set C's BUG-01 and was added to the plan as Step 2b after it was written. The executor did not take the plan's smaller option for 2b, because a probe showed it left the timer path open. One re-check of the exit budget in `runSend`'s `finally` covers both. The flaky test "a log from an onDropped while the exit gives up…" hung in 11 of 100 runs on `main` and 0 of 100 on the branch, run 4 at a time with a 25 s kill. The branch merged `main` after set C's #871 rewrote `runScript`, and the new tests were converted in the merge commit.
- **312.** It was missed in scheduling and ran last.
- **313.** A line over 1024 characters is skipped, and the 50 innermost frames are kept. The Sentry JS SDK cuts such a line at 1024 characters instead; skipping it keeps `line:col` intact. One 64 KB line took 394 ms to parse on `main`. The new test takes 7.8 s on `main` and 34 ms on the branch.
- **314.** Two commits, one per part. Each entry gets its `uuid` through a `WeakMap`, so a retry and a body split after a `413` reuse it. The events transport takes `sessionIdField` and sends the value as `$session_id`, released as a minor change.
- **315.** Datadog's documentation says a record over 1 MB is accepted with a 2xx and then truncated or dropped; this was not checked against a live account. The largest fields are cut first, one level into plain objects, and named in `logixlysiaTrimmedFields`. The message is cut last. The trim is reported once through `onError`, even across a `413` split. The executor read nested values with an `isRecord` check that accepts only a plain prototype, so an `Error` is never spread and never loses its `name` and `message`. The first merge attempt failed with "Base branch was modified" while `main` moved, and the retry merged.
- **316.** Compression uses the global `CompressionStream`, which answers the objection to `node:zlib` in the CommonJS build behind the README's earlier deferrals (old lines 448 and 531). After review, an invalid `OTEL_EXPORTER_OTLP_*COMPRESSION` value warns and is ignored, as the OpenTelemetry configuration spec asks, while an invalid option still throws. Protobuf is still deferred.
- **317.** `aiMiddleware(useLogger)` works on a module-level model. A resolver that throws or returns nothing records nothing.
- **318.** Only SSE, NDJSON and `x-vercel-ai-ui-message-stream` responses without a `content-encoding` are held, and the headers are read before the body is touched. That answers the ninth pass's zero-copy objection (old README line ~1023). Both an abort and the end of the body call `finishRequest`, which returns early once the request is closed, and a test asserts one line. Proved on Elysia 1.4.32, on 2.0.0-rc.9 in a scratch copy, and on Node 22 and 26. Set A agreed that set B owned this change to `src/index.ts`. Stale sentences on the comparison and migration pages went to set C.
- **319.** `@opentelemetry/api` 1.10.0, `sdk-trace` 3.1.2 and `context-async-hooks` 3.1.2 are exact-pinned dev dependencies; the SDK's peer range is `api >=1.10 <1.11`. Running against them found two test bugs. The mock missed the module loaded through `createRequire`, so 6 of 7 mock tests failed with the real package installed, and the "not installed" test passed without testing anything. A mutation of `src/otel.ts` proved the new tests. `bun audit` output is byte-identical to `main`'s. `@elysiajs/opentelemetry` was left out, because it pulls a high advisory through `sdk-node`.
- **320.** `idValue` rejects a value that contains `REDACTED_TEXT`, whole or in part. A masked PostHog session id is dropped too. The finding came from set B's core lane, as SEC-04, deferred in the nineteenth pass.

**Merge notes.** Every pull request merged by squash with the admin bypass the maintainer authorised for this run, once lint, typecheck, the suite, the Elysia `rc` and `next` suites, the Node 22 job and CodeQL were green on its final head. No human reviewed any of them before they merged. No branch was force-pushed. Branches that needed `main` merged it in.

- `code/snyk` failed on every head with "Code test limit reached", a quota error, not a finding.
- The exit-test flake failed the local gate of 316, 319 and 320 once each, and set A's runs too. Each passed on rerun. #880 fixed its cause.
- Local Bun was 1.4.4, not CI's 1.3.14.

### Deferred findings (vetted, not planned this round)

- **Several processes rotating one file** (CORR-01) went to set A, whose 296 documents one process per file.
- **The file sink can overshoot `maxSize` once on first open.** Handed to set A. S.
- **Left by 287.** After a `413` split, parts already delivered are counted as lost when the exit deadline abandons the batch. A `close()` called from a later `beforeExit` resolves as a success when the deadline abandoned its batch. Both still hold and are the documented contract.
- **OTLP `http/protobuf`** still needs its own encoder. M.
- **The OTLP adapters retry 500, 501 and 408**, where the spec lists 429, 502, 503 and 504. Still deferred from earlier passes.
- **Exporting more helpers from `logixlysia/http`** (DIR-04) grows the API with no demand behind it.

- **An exit test that can see the budget start over.** "entries beyond the waiting bound are dropped once the exit budget is spent" failed once on CI (Bun 1.3.14) with `sent:6`: the fourth `beforeExit` got a fresh budget. It passed 40 of 40 alone and 15 of 15 with the exit tests running side by side on this machine. The likely cause is the one the nineteenth pass recorded for 287: the unref'd 1 ms timer that starts the budget over fires while the in-process stub server's socket still holds the event loop. Since set C's #871 the process-exit tests run concurrently with no cap, about 25 child processes at once, which may make that race likelier (inferred, not measured). If it recurs, capping that describe's concurrency is a cheap first test of the cause. The fix would keep the stub's sockets from counting as the process running on. S–M.

### Direction (options for the maintainer, not built)

315, 316, 317 and 318 came from the direction lane and set A's leads, and are built. OTLP protobuf and auto-detecting a Vercel `waitUntil` stay open.

### Findings considered and rejected

- **`snapshotMeta` reading `Object.entries(meta)` outside a guard** (deferred in the nineteenth pass). The plugin cannot reach it: the top level of `meta` is always the plain object `toRecordMeta` builds (`output/index.ts`). Only a caller of `transport.log` passing a hostile Proxy reaches it.
- **`useLogger()` inside `onAfterResponse` on Elysia 2** (deferred in the nineteenth pass). On Elysia 1.4.32 it returns the request logger. On 2.0.0-rc.9, `handler/fetch.mjs` queues `afterResponse` as a microtask from inside the wrapped fetch, which keeps the request context. Not run on rc here, so it stays unverified rather than fixed.
- **Parsing Sentry's `X-Sentry-Rate-Limits`.** Relay sends `Retry-After` with every `429`, and logixlysia sends logs and events in separate envelopes, so the existing hold covers it.
- **A per-request `log.setLevel()`** (DIR-03): no demand, and it needs wiring in the core.
- The earlier deferral wording "Datadog rejects a record over 1 MB" was wrong. Datadog accepts the record and truncates it, and 315 handles that.

### Not audited this run

Real vendor backends (PostHog, Datadog, Sentry and OTLP collectors were checked against their documentation and local stubs only); Bun 1.3.14 except in CI; `packages/bench`, `packages/video` and `apps/elysia`, which are set C's. Every timing in this section comes from a machine shared by three sessions.

## December 2026 twentieth pass, set C (330–343): advisories, the suite's runtime, the changeset check, rotation errors, the comparison pages, docs samples, the skill, the home page, the contributing guide

Written on 2026-12-15 from a read-only audit of CI, scripts, test infrastructure, dependencies, the docs site, the skill and the example app at commit `612274d`. It is one of the three sets described under set A. This section covers plans 330–343 on branches `improve/p20c-*`. The sibling logging library the maintainer named as the reference is named only on the comparison and migration pages, by request, and 336 removed its name from the home page's footer label.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [330](330-in-range-advisory-fixes.md) | The lockfile takes every advisory fix its declared ranges allow | P1 | S | — | DONE — [PR #854](https://github.com/PunGrumpy/logixlysia/pull/854) — squash-merged as `6f07dc0` |
| [331](331-exit-tests-run-side-by-side.md) | The tests that wait for a process to exit run side by side | P1 | S | — | DONE — [PR #871](https://github.com/PunGrumpy/logixlysia/pull/871) — squash-merged as `00d4e1d` |
| [332](332-changeset-gate-covers-what-ships.md) | The changeset check covers every input of the published package, and has tests | P2 | S | — | DONE — [PR #860](https://github.com/PunGrumpy/logixlysia/pull/860) — squash-merged as `c1700c7` |
| [333](333-rotation-errors-are-tested.md) | The rotation error reports have tests, and the functions gate follows | P2 | S | — | DONE — [PR #882](https://github.com/PunGrumpy/logixlysia/pull/882) — squash-merged as `4ba86a2` |
| [334](334-nightly-audit-of-what-users-install.md) | A nightly job fails when an advisory reaches what users install | P2 | S | 330 | DONE — [PR #892](https://github.com/PunGrumpy/logixlysia/pull/892) — squash-merged as `f4bb68d` |
| [335](335-comparison-pages-name-the-missing-pieces.md) | The comparison and migration pages name what a migrating app loses or must do | P1 | S | — | DONE — [PR #856](https://github.com/PunGrumpy/logixlysia/pull/856) — squash-merged as `bf022ce`; three CodeRabbit findings fixed |
| [336](336-home-page-sampling-demo-shows-one-request.md) | The home page's sampling demo replays lines of the request that failed | P2 | S | — | DONE — [PR #878](https://github.com/PunGrumpy/logixlysia/pull/878) — squash-merged as `0471834` |
| [337](337-docs-samples-and-claims-match-the-code.md) | Docs samples and statements match what the code does | P2 | S | — | DONE — [PR #867](https://github.com/PunGrumpy/logixlysia/pull/867) — squash-merged as `14bc145`; one CodeQL finding fixed |
| [338](338-skill-and-introduction-cover-6-18.md) | The agent skill, the introduction and the READMEs cover what 6.15 to 6.18 added | P3 | S | — | DONE — [PR #868](https://github.com/PunGrumpy/logixlysia/pull/868) — squash-merged as `17b6ed9` |
| [339](339-docs-test-sees-package-source.md) | Turbo reruns the docs tests when the package source they import changes | P1 | S | — | DONE — [PR #873](https://github.com/PunGrumpy/logixlysia/pull/873) — squash-merged as `5234d82` |
| [340](340-workflows-small-cache-honest-bench-pinned-preview.md) | The turbo cache stays small, a failed bench fails, and the preview publisher is pinned | P2 | S | — | DONE — [PR #893](https://github.com/PunGrumpy/logixlysia/pull/893) — squash-merged as `9aa8208`; `security/snyk` failed, see below |
| [341](341-contributing-says-what-ci-adds.md) | The contributing guide says what CI runs beyond bun run check, and how to run it | P3 | S | 332 | DONE — [PR #879](https://github.com/PunGrumpy/logixlysia/pull/879) — squash-merged as `3024134` |
| [342](342-home-page-fits-a-phone.md) | The home page fits a phone without scrolling sideways | P2 | S | — | DONE — [PR #877](https://github.com/PunGrumpy/logixlysia/pull/877) — squash-merged as `56de998`; added during the run |
| [343](343-comparison-pages-after-the-stream-hold.md) | The comparison pages match the held event streams and OTLP gzip | P2 | S | 335, PR #875, PR #876 | DONE — [PR #884](https://github.com/PunGrumpy/logixlysia/pull/884) — squash-merged as `dbc7232`; added during the run |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

The plan files are kept as they were handed out, except 335, whose AWS Lambda claim was corrected after its executor stopped. 342 and 343 were not part of the audit and the advisor carried them out.

**Review record.** One executor per branch, at most two at a time on a shared machine. The advisor read every diff before pushing it. No independent reviewer ran. CodeRabbit reviewed #854 (no comments) and #856, and hit its review limit on the rest.

- **330.** `bun audit` went from 147 advisories to 34, none critical. `bun audit --production` in the package went from 1 to 0.
- **331.** `adapters/shared.test.ts` went from 61 s to about 15 s. One of its tests was already flaky on `main` (6 of 40 runs of the original file) because of a bug in `src/adapters/shared.ts`. The evidence went to set B, whose plan 311 owns it.
- **332.** The check had no tests. It now has 17, and each of 18 guards broken by hand fails at least one.
- **333.** The functions gate went from 80% to 89%. The weakest file is `src/adapters/shared.ts`, at 90.1% on Bun 1.4.5.
- **335.** The executor stopped because the reference's Elysia plugin does not deliver before a Lambda handler returns either, as the plan had claimed. CodeRabbit then found three errors: a phone pattern that missed parenthesised prefixes, a Lambda instruction that consumed the response body, and a pino claim that ignored buffered destinations.
- **336.** The message column does not fit at 375 px, so it is hidden below 640 px.
- **337.** CodeQL flagged a test that stripped tags with a pattern. The test now slices the one element it reads.
- **341.** After the temporary Elysia 2 install, `bun install` leaves Elysia 2 in the package's `node_modules`, so the undo steps delete that folder.
- **342.** The advisor first blamed the hero's grid. Measuring the built page showed two config chips that could not wrap.
- **343.** Follows set B's #875 and #876, which made two sentences from 335's pages wrong.

**Merge notes.** Every pull request merged by squash with the admin bypass the maintainer authorised for this run, once lint, typecheck, the suite, the Elysia `rc` and `next` suites, the Node 22 job and CodeQL were green on its final head. No human reviewed any of them before they merged. `code/snyk` failed on every head with "Code test limit reached", a quota error, not a finding. `security/snyk` failed on #893, which adds `pkg-pr-new` to the root `package.json`. Snyk scans the whole tree when a manifest changes, the package has no dependencies, and `bun audit` lists the same 34 advisories as `main`. No branch was force-pushed.

The docs bot opened [#883](https://github.com/PunGrumpy/logixlysia/pull/883) for the migration page after #876. #884 covers the same sentences, so #883 was closed.

### For the maintainer

- **Look at the first nightly run of 334.** Its job runs only on the schedule, so no pull request has run it.
- **Protect `main`.** It requires no status checks, and the release pull request gets no CI run, so a release can merge untested. This is a repository setting.
- **The release pull request** ([#861](https://github.com/PunGrumpy/logixlysia/pull/861)) is left open, because merging it publishes to npm.

### Deferred findings (vetted, not planned this round)

- **The remaining 34 advisories** sit in the docs site, the video package and dev tooling, and need major upgrades.
- **Any edit to `CHANGELOG.md` satisfies the changeset check's release marker.** S.
- **`cd apps/elysia && bun run dev` fails in a fresh clone** until the package is built. The READMEs now start it from the root, where turbo builds first.
- **Root `bun run dev` moves the docs site to port 3002**, because the video app takes 3000.
- **`bunfig.toml` still names `otel-api.ts` as the weakest file for lines** (84.6%). 333's executor measured it at 100%, and the lowest figure it saw was `src/helpers/status.ts` at 86.1%. S.
- **`bun add` on the pinned Bun 1.3.14 strips every `libc` field from `bun.lock`.** 340 added its entries by hand.

### Direction (options for the maintainer, not built)

- The reference's unreleased Polylane adapter and non-throwing `getLogger()` wait for its next release. Set B built the third unreleased change, a logger function for `aiMiddleware` ([#885](https://github.com/PunGrumpy/logixlysia/pull/885)).

### Findings considered and rejected

- **Removing the conflict labeler** to save about 28 s per push: plan 278 turned it back on deliberately.

### Not audited this run

The plugin core and the adapters (sets A and B); the video package beyond its build; the docs site on a real phone; the live site.

## December 2026 nineteenth pass, first set (260–277): `null` options, adapter error text, validation error summaries, rescued lines, `redactKeys`, forks outside a request, the Datadog site, anonymous PostHog events, concurrent adapter requests, timing tests, the coverage gate, the docs checker, memory records, AI tool calls, Sentry Issues, `defineErrors` links and meta, the comparison pages, Elysia rc.9

Written on 2026-12-11 from a read-only audit of this repository at commit `1f3f0d3`, with each plan stamped at the `main` it was branched from. The maintainer's request again ran in two sessions on the same machine. This session took plans 260–277 on branches `improve/p19-*`. The other session took plans 278–289 on branches `improve/p19b-*` and records them in its own section from its own docs pull request. Whichever of the two docs pull requests merges second merges `main` into its branch. Neither session pushed to a branch of the other. The sibling logging library the maintainer named as the reference is named only on the comparison and migration pages, by request.

Plan 277 was not part of the audit. Elysia's `rc` tag moved to `2.0.0-rc.9` during the run, which reports static routes the way 1.x does, and the "Test on Elysia rc" job failed on every open pull request until 277 changed the test helper to ask a bare Elysia app what it reports.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [260](260-null-option-keeps-the-preset-value.md) | A `null` option counts as unset, so it never overrides a preset value | P1 | S | — | DONE — [PR #820](https://github.com/PunGrumpy/logixlysia/pull/820) — squash-merged as `5e862de` |
| [261](261-adapter-errors-omit-the-backend-body.md) | An adapter's delivery error names the HTTP status, not the backend's response text | P1 | S | — | DONE — [PR #819](https://github.com/PunGrumpy/logixlysia/pull/819) — squash-merged as `30d8cd3` |
| [262](262-only-elysia-validation-errors-are-summarised.md) | Only Elysia's validation errors are summarised; an app error named `ValidationError` keeps its message and stack | P2 | S | — | DONE — [PR #824](https://github.com/PunGrumpy/logixlysia/pull/824) — squash-merged as `dddce93`; executor stopped once, see below |
| [263](263-rescued-lines-keep-the-context-they-were-logged-with.md) | A line tail sampling rescues shows the context and data it was logged with | P2 | S | — | DONE — [PR #821](https://github.com/PunGrumpy/logixlysia/pull/821) — squash-merged as `388c1b6` |
| [264](264-redact-keys-are-normalised-once.md) | Each `redactKeys` list is normalised once, not on every key check | P2 | S | — | DONE — [PR #818](https://github.com/PunGrumpy/logixlysia/pull/818) — squash-merged as `ed33572`; one CodeRabbit finding fixed |
| [265](265-fork-outside-a-request-reports-its-failure-quietly.md) | A fork outside a request reports its failure by the error's type only, rate-limited | P2 | S | 253 (merged) | DONE — [PR #822](https://github.com/PunGrumpy/logixlysia/pull/822) — squash-merged as `ea9b493` |
| [266](266-datadog-site-is-checked-at-creation.md) | The Datadog transport rejects a `site` that is not a bare hostname when it is created | P2 | S | — | DONE — [PR #825](https://github.com/PunGrumpy/logixlysia/pull/825) — squash-merged as `32d3246` |
| [267](267-posthog-records-without-a-user-are-anonymous.md) | PostHog events without a user are sent as anonymous events | P2 | S | — | DONE — [PR #827](https://github.com/PunGrumpy/logixlysia/pull/827) — squash-merged as `718e1c9` |
| [268](268-adapters-can-send-several-batches-at-once.md) | Adapters can send several batches at once, with `maxConcurrentRequests` | P2 | M | — | DONE — [PR #831](https://github.com/PunGrumpy/logixlysia/pull/831) — squash-merged as `4641840`; one review finding fixed |
| [269](269-timing-tests-wait-for-what-they-check.md) | Timing tests wait for the lines they check, and time bounds leave room for a loaded machine | P2 | M | — | DONE — [PR #836](https://github.com/PunGrumpy/logixlysia/pull/836) — squash-merged as `9a9bc8e` |
| [270](270-coverage-gate-and-lockfile-check-catch-what-they-should.md) | The coverage gate sits just under the weakest file, and lint catches a hand-edited lockfile version | P3 | S | — | DONE — [PR #841](https://github.com/PunGrumpy/logixlysia/pull/841) — squash-merged as `8beebe8`; premise corrected, see below |
| [271](271-docs-checker-has-tests-and-checks-nav.md) | The repo's tooling scripts have tests, and the docs checker catches navigation drift | P3 | M | — | DONE — [PR #847](https://github.com/PunGrumpy/logixlysia/pull/847) — squash-merged as `9367b41` |
| [272](272-memory-records-carry-the-route-and-the-readme-lists-recent-api.md) | Memory records carry the matched route, and the README lists the 6.17.0 API | P3 | S | 254 (merged) | DONE — [PR #829](https://github.com/PunGrumpy/logixlysia/pull/829) — squash-merged as `8589241` |
| [273](273-ai-lines-carry-tool-calls-and-steps.md) | AI lines carry the tools the model asked to call, as `ai.toolCalls` | P3 | S | — | DONE — [PR #838](https://github.com/PunGrumpy/logixlysia/pull/838) — squash-merged as `4173c39` |
| [274](274-sentry-can-open-issues-for-server-errors.md) | The Sentry transport can open Issues for server errors, with `issues: true` | P3 | M | — | DONE — [PR #844](https://github.com/PunGrumpy/logixlysia/pull/844) — squash-merged as `8c320ff` |
| [275](275-define-errors-takes-a-catalog-link-and-entry-meta.md) | `defineErrors` takes a catalog-wide `link` and per-entry `meta` | P3 | S | 249 (merged) | DONE — [PR #840](https://github.com/PunGrumpy/logixlysia/pull/840) — squash-merged as `cc0eca5` |
| [276](276-comparison-pages-match-both-libraries.md) | The comparison and migration pages match both libraries today, and the docs show how to log the Better Auth user | P3 | S | 273, 274, 275 | DONE — [PR #848](https://github.com/PunGrumpy/logixlysia/pull/848) — squash-merged as `66bd745` |
| [277](277-request-route-on-elysia-2-rc-9.md) | Route tests expect a static route wherever Elysia reports one | P1 | S | — | DONE — [PR #828](https://github.com/PunGrumpy/logixlysia/pull/828) — squash-merged as `bde339f` |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

The plan files are kept as they were handed out, except where an executor corrected its own plan after it found the premise wrong.

**Review record.** One executor per plan, each on its own branch and worktree. Each executor that changed `src/` or a script proved its new tests fail on `main`'s source and pass on the branch before it reported. The advisor read every diff before pushing it. Only 268 had an independent reviewer. CodeRabbit reviewed #818 before it reached its review limit and reviewed nothing after that.

- **262.** The executor stopped: on Elysia 2, the error `Validator.create().From()` throws has no `type` field, so the plan's name check missed it. The advisor chose to accept both shapes, `type` a string or absent, and drop the name check.
- **264.** CodeRabbit found that the cache, keyed by the array, missed names added to that same array after the first check. A follow-up commit reuses a cached entry only while the array holds the same names, with a test that fails on the first cache.
- **268.** The independent review found that with more than one request in flight, `flush()` kept starting sends until the buffer was empty. That sent lines logged after the call and could reject on their failure. A one-line fix stops at the flush's target, with a test that fails without it. The first fix commit failed `no-unmodified-loop-condition` in CI, and a follow-up moved the condition into a named helper. The docs now say a `Retry-After` holds back only the batch it answered.
- **270.** The finding assumed Bun compares the coverage threshold with the total. Bun compares it with each file, so the gate's real floor is the weakest file, not the total of about 99%. The new threshold, `{ lines = 0.82, functions = 0.80 }`, sits just under the weakest file on every Bun and Elysia combination CI runs.
- **271.** The new nav check found real drift on its first run: `usage` was second in `meta.ts` and seventh in `docs.json` since #612. The fix is in the same pull request.
- **273.** No `steps` field was added. Each step of a tool loop is one model call, and `ai.calls` already counts them.
- **274.** Sentry allows one event per envelope and no logs beside it, so events go through a second queue with one entry per request. With `issues` off the transport is the object it was before.
- **277.** A test-only fix. The source already reported the static route on rc.9.

**After the merges.** The docs bot opened [#826](https://github.com/PunGrumpy/logixlysia/pull/826) from 263 (the enrichers page said rescued lines pick up response-phase fields). The advisor checked it against #821 and merged it as `3119e53`. The release pull request ([#823](https://github.com/PunGrumpy/logixlysia/pull/823)) is left for the maintainer, because merging it publishes to npm.

**Merge notes.** Every pull request merged by squash with the admin bypass the maintainer authorised for this run. Before each merge, lint, typecheck, the suite, the Elysia `next` suite and CodeQL were green on its final head, and the Node 22 job too once the other session added it. No human reviewed any of them before they merged.

- `code/snyk` failed on every head with "Code test limit reached", a quota error, not a finding.
- `security/snyk` also failed on #841 and #847. Both change a `package.json` script and no dependency. Snyk scans the dependency tree whenever a manifest changes, and `bun audit` lists 147 known advisories already in that tree.
- Before #828 merged, "Test on Elysia rc" failed on every pull request with the same eight `request.route` tests, the set `main` failed. The advisor diffed each failure list against `main`'s before merging.
- Branches that needed `main` merged it in as a merge commit. No branch was force-pushed.

### Deferred findings (vetted, not planned this round)

- **The plugin entry file holds most of the hook wiring.** Splitting it is a refactor with no behaviour change, and it would collide with every open pull request. M–L.
- **Audit records.** The reference library has `log.audit`, and Logixlysia has no equivalent. The migration page now names the `mergeContext` plus `tail.keep` workaround. Build it only if users ask. M.
- **A Better Auth subpath export.** The recipe in `features/request-context.mdx` needs only the public API, so a subpath would add an export for six lines of code.
- **Sentry Issues, left by plan 274.** Only `Retry-After` is honoured, and the per-category `X-Sentry-Rate-Limits` header is not parsed. The stack parser reads V8 and Bun frames only. No event has been sent to a real Sentry project.
- **AI tool timing and tool errors, left by plan 273.** Both happen in the SDK's tool loop outside the model middleware. The SDK's tool execution callbacks are the likely hook.
- **`defineErrors` `meta`, left by plan 275.** It is read-only in the types and not frozen at runtime. `is()` narrows to `HttpError`, not to the catalog error type.
- **Coverage, left by plan 270.** `src/output/file.ts` and `src/helpers/otel-api.ts` are small, so they move the per-file floor in steps of about 15 points. Raising the gate needs tests for those two files first.
- **Known advisories in the dependency tree** (`bun audit`: 3 critical, 64 high), mostly through the docs site, the video package and dev tooling. Upgrading them is its own pass.

The other session planned three findings this audit also raised: per-line query redaction (282), batching file sink writes (283) and Loki partial writes (285). They are in its section.

### Direction (options for the maintainer, not built)

Plans 268, 273, 274, 275 and 276 built this pass's direction options. Audit records and the Better Auth subpath are above.

### Findings considered and rejected

- **A `steps` field on AI lines**: `ai.calls` already counts the steps of a tool loop.
- **Joining a catalog `link` string with each code**: guessing about slashes, `#` and case would get some sites wrong. A string is used as is, and a function builds a URL per entry.

### Not audited this run

Real vendor backends (Sentry and the reference library were checked against documentation, source and the published tarball only); Bun versions other than 1.3.14 and 1.4.5; `packages/bench`, `packages/video` and `apps/elysia`. Every timing in this section comes from a shared two-core machine under load averages of 9 to 38, so compare ratios, not absolute times.

## December 2026 nineteenth pass, second set (278–289): the labeler and recording cleanup, one unserializable value, the AI price table, slow thresholds, redacting a request once, file sink batching, `Retry-After` holds, Loki partial writes, the hook-path logger, flushing before a script exits, user ids for Sentry, Datadog and OTLP, Node 22 in CI

Written on 2026-12-11 from a read-only audit of this repository at commit `1f3f0d3`, run in four lanes: the plugin core, the adapters, tests and CI, and direction. This is the other session of the nineteenth pass, on branches `improve/p19b-*`. The first set (260–277) is above and came from its own docs pull request. The two sessions started from the same request one second apart. Once this session saw the overlap, it dropped the five findings the first set had already planned or merged (the adapter error body, anonymous PostHog events, a fork outside a request, the memory record's route and the comparison pages) and renumbered its plans from 278 so no file name repeats. Neither session pushed to a branch of the other. The sibling logging library the maintainer named as the reference is named only on the comparison and migration pages, by request.

Plans 284, 285 and 288 were written before the renumbering, and their text still uses the draft numbers: 255 means the draft the first set's 261 replaced, 258 means the draft its 267 replaced, and 264 and 265 mean 284 and 285.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [278](278-labeler-runs-again-and-recordings-die-with-their-pr.md) | The labeler runs on every pull request again, and a recording published after its pull request closed is deleted | P1 | S | — | DONE — [PR #830](https://github.com/PunGrumpy/logixlysia/pull/830) — squash-merged as `3d07476` |
| [279](279-one-unserializable-value-replaces-only-itself.md) | One value that cannot be serialized replaces only itself, not the whole line or the whole `context` | P1 | S | — | DONE — [PR #842](https://github.com/PunGrumpy/logixlysia/pull/842) — squash-merged as `557ddbe`; two review rounds, four findings fixed |
| [280](280-ai-price-table-is-read-on-every-call.md) | `aiMiddleware` checks and reads the price table each time it is called | P2 | S | — | DONE — [PR #833](https://github.com/PunGrumpy/logixlysia/pull/833) — squash-merged as `b783328` |
| [281](281-one-slow-threshold-moves-the-others-default.md) | Setting only one slow threshold moves the other's default, so a line is never green and slow at once | P3 | S | — | DONE — [PR #843](https://github.com/PunGrumpy/logixlysia/pull/843) — squash-merged as `3b2b7a3` |
| [282](282-redact-each-request-url-once.md) | With `autoRedact`, a request's URL and method are redacted once per request, not once per line | P2 | S | — | DONE — [PR #846](https://github.com/PunGrumpy/logixlysia/pull/846) — squash-merged as `80e3eea` |
| [283](283-file-sink-batches-lines-that-wait-for-a-write.md) | Lines that wait for a file write go out together in the next write | P2 | S | — | DONE — [PR #837](https://github.com/PunGrumpy/logixlysia/pull/837) — squash-merged as `c24b54f`; one review finding fixed |
| [284](284-retry-after-holds-the-whole-queue.md) | A `Retry-After` holds the adapter's queue, not only the batch that got it | P2 | S | 268 (merged) | DONE — [PR #834](https://github.com/PunGrumpy/logixlysia/pull/834) — squash-merged as `c68fd84`; ported onto 268, two review rounds, seven findings fixed |
| [285](285-loki-counts-only-the-lines-it-rejected.md) | Loki reports only the lines it rejected when it stored the rest of a push | P2 | M | 261 (merged) | DONE — [PR #839](https://github.com/PunGrumpy/logixlysia/pull/839) — squash-merged as `ff67e57`; two review findings fixed |
| [286](286-hook-path-request-gives-the-callers-logger-back.md) | A request served on the hook path gives the caller's `useLogger()` back when it ends | P2 | M | — | DONE — [PR #845](https://github.com/PunGrumpy/logixlysia/pull/845) — squash-merged as `57210a2` |
| [287](287-batched-entries-go-out-before-a-script-exits.md) | A script that ends with log entries still buffered sends them before it exits | P2 | S | 284 | DONE — [PR #850](https://github.com/PunGrumpy/logixlysia/pull/850) — squash-merged as `e12d5b0`; five design rounds, two CodeRabbit findings fixed, one CI test leak fixed |
| [288](288-send-the-user-id-to-sentry-datadog-and-otlp.md) | Sentry, Datadog and OTLP receive the request's user id under their own user attribute | P2 | S | 267 (merged) | DONE — [PR #835](https://github.com/PunGrumpy/logixlysia/pull/835) — squash-merged as `fbede9d` |
| [289](289-ci-serves-requests-on-node-22.md) | CI serves real requests through the built package on Node 22 | P2 | S | — | DONE — [PR #832](https://github.com/PunGrumpy/logixlysia/pull/832) — squash-merged as `f9f5d12` |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

The plan files are kept as they were handed out, apart from a note at the top of 282, 284, 285 and 288 that maps the draft numbers or records a limitation found later. Where the merged change differs from its plan, the review record says how.

**Review record.** One executor per plan, each on its own branch and worktree. Each executor that changed `src/` proved its new tests fail on `main`'s source and pass on the branch. The advisor read every diff. 279, 282, 283, 284, 285, 286 and 287 also had an independent reviewer. The fix rounds on 279, 283, 284 and 287 had a second reviewer, who undid each fix to see its test fail. CodeRabbit's findings on #834 and #837 are below. It reached its review limit before the later heads.

- **279.** The first review found that boxed primitives next to an `Error` were written as `{"0":"s"}` or `{}`, that copying each child made the error path about twice as slow, and that a nested Proxy that throws still cost the text console its line. The fix round unboxes String, Number, Boolean and BigInt boxes, runs the old single pass first and copies child by child only after it throws, and prints `[Unserializable]` for a field that cannot be inspected. Against `main`, 39 inputs `main` could write give the same bytes, and the error path runs at 0.99 to 1.05 of `main`'s time. The second review found that reading a value's tag could throw outside the guard. The advisor moved that read inside it, with a test that fails without the move.
- **281.** The audit proposed a startup error when `slow` is above `verySlow`. That would have broken configs that set only one of them, so the plan lets the unset threshold follow the one that is set.
- **282.** The redacted copy lives on the plugin instance, so two instances with different `redactKeys` still redact differently, and a test fails when the cache moves to module scope. With `autoRedact` on, a line costs 0.43 to 0.65 of `main`'s time in interleaved runs. The copy keeps the headers of the request's first line, which only matters for a `Request` the user built and changes later; a value can go missing that way, but none leaks.
- **283.** The review found that an unbounded backlog written in one batch overshot `maxSize` about fifty times. The backlog is now split where the file would rotate and at 1 MiB per write. CodeRabbit's one finding, that copying the rest of the backlog after each part is quadratic, was not taken: it costs only when `maxSize` is tiny, and then each part's rotation costs far more.
- **284.** The first set's 268 merged first and added concurrent sends, so the hold was ported onto it. The first review found that a timer drain still sent during a hold. The second found that a delivery that lifted a hold left the timer armed for the whole hold, which stalled later entries for up to the `Retry-After`. CodeRabbit found that a shorter `Retry-After` cut a longer hold short and that a send a `log()` started went through a hold. All of these are fixed, each with a test that fails without its fix. The merged rule: requests already in flight carry on, no new automatic send starts until the hold ends or a batch is delivered, and only `flush()` and `close()` send during it.
- **285.** The review found that splitting Loki's grouped message on `"; "` broke on a line that held `"; "`, and that every failed body was read in full. The split now happens only before a group prefix, and a body is read in full only for a 400.
- **286.** On Elysia 1.4 the caller now gets its logger back after a sync inner request on the hook path. 20 concurrent forwarded requests each logged to their own route; on `main` all 20 lines were lost. On Elysia 1.4, an inner handler that awaits, `aot: false`, or an inner request that ends in an error still leaves the inner logger in place, and the request-context page says so. On Elysia 2 none of this happens, with or without the fix. The `mount()` test mounts a handler function, because Elysia 2 does not mount a whole app.
- **287.** Plan 287 took five designs, each checked by an independent verifier on Bun 1.3.14, Bun 1.4.5 and Node 26 against the built `dist`. Closing the queue at `beforeExit` dropped what a later listener logged. A budget that never started over let a listener that logs on every firing run forever. Giving up on that budget then dropped buffered lines while the process ran on: 4 of 20 jobs reached the backend in a job loop. Reporting only at `exit` and guessing liveness from a 100 ms gap lost short jobs. An unref'd 1 ms timer that restarts the budget restarted it without end, so a Node server holding keep-alive connections in the same process never exited. The merged design sends at `beforeExit` and drops nothing. Exit rounds run only within 10 s of the first `beforeExit`, timed on a monotonic clock. A round whose backend does not answer in time ends exit sending for good, and what is still held is reported synchronously at `exit`, `process.exit()` included. With a listener that logs on every firing, fast backends end in at most 0.5 s, a backend that never answers ends in at most 5.3 s, and the Node keep-alive case ends in at most 12.5 s. `main` ends in about 0.1 s in every case, but sends and reports nothing. A 20-job `beforeExit` loop delivers all 20. Dropping the round cap, the deadline stop, the 10 s window, the late report pass or the ended-batch skip each fails at least one test. CodeRabbit's two findings on hooks that log during the exit report and on the waiting bound while the budget is spent are fixed. Of its later findings, the delayed exits are listed under deferred findings, the docs now say that a batch filled right after the rounds waits, and one is rejected below. The last review found only documentation that claimed more than the code does, and those sentences now bound the ten seconds to the sends the exit rounds start. On CI, the Elysia `rc` leg then failed three times, each time with one more request than a hold test expected. A temporary trace of each stubbed `fetch` showed that request carried `["late"]`. A test in `concurrent-requests.test.ts` logged that line after its flush, never closed its transport, and the line went out on the 60-second interval timer into whatever later test stubbed `fetch`. The new exit tests block the runner for several seconds each, which moved that minute into the hold tests. The test now closes its transport, and a probe that waits 61 seconds after it sees no request.
- **288.** The merge with the first set's 267 (anonymous PostHog events) conflicted in `posthog.ts`. The advisor kept 267's `$process_person_profile: false` and read the id through the shared reader.

**Merge notes.** Every pull request merged by squash with the admin bypass the maintainer authorised for this run, after lint, typecheck, the suite, the Elysia `rc` and `next` suites, the Node 22 job and CodeQL were green on its final head. No human reviewed any of them before they merged. `code/snyk` failed on every head with "Code test limit reached", a quota error, not a finding. Branches that needed `main` merged it in as a merge commit. No branch was force-pushed. The release pull request is left for the maintainer, because merging it publishes to npm.

### Deferred findings (vetted, not planned this round)

- **`redactKeys` with a dotted path** (`'context.userId'`) matches nothing, because keys are compared one segment at a time. S.
- **A redacted user id is sent as the user id `[REDACTED]`** to Sentry, Datadog and PostHog when `redactKeys` lists the id field. Skipping the attribute when the value is the redaction marker is likely enough. S.
- **The file sink can overshoot `maxSize` once on first open**, because the room left is computed before the file is opened. 283 narrowed it. S.
- **`snapshotMeta` reads `Object.entries(meta)` outside a guard**, so a top-level Proxy that throws on `ownKeys` still costs the line. S.
- **`useLogger()` inside `onAfterResponse` returns the no-op logger on Elysia 2**, while the request-context page says hooks after the plugin stay scoped. No test covers it. Found while executing 286. S–M.
- **Hook-path limits left by 286 on Elysia 1.4.** A caller already holding a finished inner request's logger keeps it after a later sync inner request, where `main` gave the no-op logger. Forwarding the same `Request` object on the hook path still loses the caller's line, as on `main`. Both are fine on Elysia 2 and on a real server, where each request starts a fresh context.
- **Left by 284.** While a hold is on and nothing is in flight, the combined `queue-full` message to `onError` waits for the next send to end. `onDropped` fires at once.
- **Left by 279.** On the error path, a box whose `toString` or `valueOf` is overridden writes its inner value where `main` used the override, and a sibling getter runs three times instead of twice.
- **Left by 287.** An interval-timer send that waits behind an exit round's request starts after the round's deadline and can hold the process for up to the adapter's request `timeout`: 35 s with `timeout: 30000`, where `main` exits at once. With a `timeout` above 5 s and a backend slower than 5 s, a request in flight when a round ends is aborted and reported `send-failed` even though the backend stored it. Having the timer drain check `holdsOwnSends()` likely fixes both. After a 413 split, parts already delivered are counted as lost when the exit deadline abandons the batch. A `close()` called from a later `beforeExit` listener resolves as a success when the deadline abandoned its batch, though the hooks still report the loss. An adapter whose first entry arrives during `beforeExit` with `maxBatchSize: 1` sends outside the deadline, bounded by its request `timeout`. On Bun 1.3.14 only, a line logged during `beforeExit` with `maxBatchSize: 1` while a request is in flight is reported at exit, not sent. `process.exit()` with entries still buffered and no `onError` now prints one error to stderr; before, the loss was silent. S–M.
- **Several processes rotating one file** can lose lines, Datadog rejects a record over 1 MB, a Vercel `waitUntil` is not detected on its own, and the coverage gate could rise once `src/output/file.ts` and `src/helpers/otel-api.ts` have tests. Each is its own plan.

### Direction (options for the maintainer, not built)

287 and 288 came from the direction lane and are built. The lane's comparison-page corrections went to the first set's 276. Auto-detecting a Vercel `waitUntil` for Elysia apps is the open option, listed above.

### Findings considered and rejected

- **A startup error when `slow` is above `verySlow`** (281): it would break a config that sets only one threshold, and letting the unset one follow fixes the colour without an error.
- **Caching the AI price table check** (280): the cache was keyed by the table object, so an edit to that object after the first call was never checked. Checking on every call costs microseconds.
- **Installing the exit listeners when an adapter is built** (287, CodeRabbit): the ten-second window would then open before an app's first log, so a script that logs for the first time late in `beforeExit` would have its lines reported lost instead of sent. The window opens at the first `beforeExit` after an adapter received an entry, which still bounds the process, and the docs say so.
- **Joining backlog parts by offset in the file sink** (283, CodeRabbit): see the review record.

### Not audited this run

Real vendor backends (Loki, Sentry, Datadog and OTLP were checked against their documentation and local servers only); Bun versions other than 1.3.14 and 1.4.5; Node other than 22 in CI and 26 locally; `packages/bench`, `packages/video` and `apps/elysia`. Every timing in this section comes from a shared machine under load averages of 7 to 33, so compare ratios, not absolute times.

**Maintainer step.** The repository's default `GITHUB_TOKEN` permission is write, and Actions may approve pull requests. Setting the default to read, with each workflow asking for what it needs, is a repository setting this run did not change.

## December 2026 eighteenth pass, first set (222–232): startup checks for every option, signatures and query values in free text, the log text fast path, the access line's context, Sentry span ids, Loki labels and header values, WebSocket 101, an out-of-range `HttpError` status, the banner on a quiet console, rotation off the write chain, `toJSON` results in `withRedaction`

Written on 2026-12-09 and 2026-12-10 from a read-only audit of this repository at commit `8ef9232`. The maintainer's request again ran in two sessions, this time on the same machine. This session took the plugin core, the adapters, output and redaction, as plans 222–239 on branches `improve/p18a-*`. The other session took tests, CI, the published artifact, the docs and direction, as plans 240–259 on branches `improve/p18b-*`, and records them in its own section from its own docs pull request. Whichever of the two docs pull requests merges second rebases. Neither session pushed to a branch of the other. Plans 233–239 were reserved and not written. The sibling logging library the maintainer named as the reference is named only on the comparison and migration pages, by request.

Six of the eleven plans come from the seventeenth pass's deferred findings: 222 (the options that plan 219 left unchecked), 223 (credentials in a query string and the signature and session key names), 225 (the access line's merge), 226 (the Sentry integer type and the missing `span_id`), 227 (Loki label names, and a header value that makes `fetch` throw) and 228 (a WebSocket upgrade logged as 200).

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [222](222-check-every-option-type-at-startup.md) | Every plugin option with a fixed type or range is checked when the plugin is created | P1 | S | — | DONE — [PR #787](https://github.com/PunGrumpy/logixlysia/pull/787) — squash-merged as `f8a017a`; one review round, four findings fixed |
| [223](223-mask-signature-and-session-query-params.md) | `autoRedact` masks signatures, session ids and sensitive query values in free text | P1 | M | — | DONE — [PR #799](https://github.com/PunGrumpy/logixlysia/pull/799) — squash-merged as `d54cd8a`; review passed, two CodeRabbit findings fixed |
| [224](224-sanitize-log-text-fast-path.md) | `sanitizeLogText` returns clean text without a per-character loop and stops scanning at the length limit | P2 | S | — | DONE — [PR #794](https://github.com/PunGrumpy/logixlysia/pull/794) — squash-merged as `bfd596a` |
| [225](225-access-line-merges-context-once.md) | The access line reads the request context once instead of deep-merging it with itself | P2 | S | — | DONE — [PR #788](https://github.com/PunGrumpy/logixlysia/pull/788) — squash-merged as `f1c6c0f`; one test fixed for Elysia 2 |
| [226](226-sentry-span-id-and-safe-integers.md) | Sentry logs carry the span id, never send an all-zero trace id, and type only safe integers as `integer` | P2 | S | — | DONE — [PR #789](https://github.com/PunGrumpy/logixlysia/pull/789) — squash-merged as `535504f` |
| [227](227-reject-bad-loki-labels-and-header-values-at-creation.md) | A Loki label name or an HTTP header value that can never be sent fails when the transport is created | P2 | S | — | DONE — [PR #793](https://github.com/PunGrumpy/logixlysia/pull/793) — squash-merged as `4f48efd` |
| [228](228-websocket-upgrade-logged-as-101.md) | A WebSocket upgrade's HTTP line logs status 101, the status the client got | P2 | S | — | DONE — [PR #792](https://github.com/PunGrumpy/logixlysia/pull/792) — squash-merged as `783a3ab` |
| [229](229-http-error-status-out-of-range.md) | An `HttpError` with a status no response can carry answers 500 instead of crashing the request | P2 | S | — | DONE — [PR #786](https://github.com/PunGrumpy/logixlysia/pull/786) — squash-merged as `6205dad`; first design replaced |
| [230](230-startup-banner-respects-quiet-modes.md) | The startup banner stays off by default when the console is JSON or switched off | P2 | S | — | DONE — [PR #785](https://github.com/PunGrumpy/logixlysia/pull/785) — squash-merged as `56cdd40`; one CodeRabbit finding fixed, the second in [#808](https://github.com/PunGrumpy/logixlysia/pull/808) |
| [231](231-rotation-compresses-off-the-write-chain.md) | Writes to a rotated log go on while the old file is compressed and cleaned up | P3 | M | — | DONE — [PR #798](https://github.com/PunGrumpy/logixlysia/pull/798) — squash-merged as `a8a0fc8`; six review findings fixed |
| [232](232-with-redaction-walks-to-json.md) | `withRedaction` redacts what a transport will serialize: `toJSON` results, `Map`s, `Set`s and class instances | P2 | S–M | — | DONE — [PR #796](https://github.com/PunGrumpy/logixlysia/pull/796) — squash-merged as `111eb34`; seven review findings fixed |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

The plan files are kept as they were handed out. Where the merged change differs from its plan, most of all for 222, 223 and 229, the review record below says how.

**Review record.** One executor per plan, each on its own `improve/p18a-*` branch. The advisor's notes record an independent review of 222, 223, 231 and 232. For 224, 226, 227 and 228 the pull request thread holds no review finding and no commit follows the first push, and this record does not say whether a reviewer read them. CodeRabbit reviewed three heads before it reached its review limit: the first head of #785, the first design of #786 and the head of #799 before its fix round. Fix rounds below are read from each pull request's commits. Review findings come from the advisor's notes and the pull request threads.

- **222.** One review round, one fix round. The review found that capping `contextDepth` at 8 was wrong, that rejecting `null` broke configs that already worked, that an octal mode string with leading zeros such as `'00600'` was rejected, and that sentences in the changeset and the docs were false. The fix round accepts any non-negative `contextDepth` and makes the context tree write a repeated object as `[Circular]`, so `contextDepth: Infinity` with a self-referencing context no longer overflows the stack. It treats `null` as the default for every option except `requestId`, where `null` crashed before. It changes the octal pattern to allow leading zeros, and it corrects the wording.
- **223.** An independent review passed it, with 0 regressions in a differential fuzz of 300,000 strings against `main`, by the advisor's notes. CodeRabbit raised two findings on `2130f6f`, the head before the fix round, and both were real. An apostrophe ended a sensitive query value, so `?token=abc'def` kept `def`. A sensitive query value in a URL nested inside a harmless value, such as `?next=https://target.example/?token=X`, was not checked. One fix round fixed both, gated the two query passes on the same check, skipped `decodeURIComponent` for a name that holds no `%`, and added a test that passes `redactKeys` through to free text. An ASCII-only decode of names was faster, but a percent-encoded non-ASCII name listed in `redactKeys` stopped matching, so `decodeURIComponent` stays for names with `%`. The pull request body gives the cost per input shape against `main`. Both CodeRabbit threads have no reply on GitHub yet. Replies are drafted and wait for the maintainer's approval.
- **224.** One commit, merged as first pushed. The output is the same byte for byte: the new tests compare 20,000 seeded random strings against the old function body, and the escape regex was checked against all 1,114,112 code points.
- **225.** The first head failed the Elysia `rc` and `next` CI jobs, because a new test read `app.store`, which Elysia 2 does not expose the same way. One commit changed the test to reach the logger from inside the handler. The source change did not move.
- **226.** Three commits, merged as first pushed. No live Sentry project was used.
- **227.** Three commits, merged as first pushed. The header check uses the platform's own `Headers` constructor, and Bun 1.4.5 and Node 26 gave the same answer for every case in the tests.
- **228.** Three commits, merged as first pushed. The WebSocket suite also passed with `elysia@2.0.0-rc.7` and `elysia@2.0.0-beta.32`, installed locally and not committed.
- **229.** The first design gave a bare `HttpError` its own `toResponse`. With `aot: false` Elysia calls `toResponse()` before the error hooks run, so a user's `onError` was skipped. CodeRabbit reviewed that first design and raised nothing. The design was replaced: the constructor now stores 500 for a status that is not an integer from 200 to 599, so the field, `toJSON()`, the response, the log line and `onError` all see 500 in both `aot` modes. The new tests fail on the first design's source (50 pass, 18 fail).
- **230.** CodeRabbit raised two findings on the first head. A follow-up took the first: both docs pages and the type comment now say that `preset: 'dev'` turns the banner on, and a new test covers the `simple` format with a JSON console. The second asked to limit the stdout claim to the startup message, because transports may write other output. The changeset was reworded, and [#808](https://github.com/PunGrumpy/logixlysia/pull/808) changed the sentence on `apps/docs/content/features/startup.mdx` that said stdout "stays machine-readable".
- **231.** One review round. It found that count retention deleted the newest raw rotated file when a later gzip failed, because the late archive looked newer, and that nothing held back rotation when writes outpaced gzip. It also found a docs sentence that claimed too much, that an `onRotationError` that throws broke the archive queue, a test name that did not say what the test shows, and changeset wording. The fixes went on in five commits. A `.gz` keeps its source file's mtime, a rotation waits for the previous rotation's archive work, and a throwing `onRotationError` goes to `console.error`. In the 5 s stress probe in the pull request, the most rotated files on disk at once went from 861 with `maxFiles: 1` and 368 with `maxFiles: 2` on the head before the fixes to 3 and 4. A one-line write 1 ms after a 200 MiB rotation took 25 to 144 ms, against 5.5 to 24 s on `main`.
- **232.** One review round, one fix round. The review found seven things. A throwing getter, a throwing Proxy trap or a `Map` key whose `String()` throws made the walk throw. A redacted `Error` copy carried Bun's `line`, `column` and `sourceURL`. Boxed primitives came out wrong. `toJSON` was called again on its own result, and it was called without its key argument. One new test also passed on `main`, and a comment about binary data was wrong. The fix round fixed all seven: an unreadable value becomes `'[Unserializable]'` and its siblings are still redacted. In a differential probe of 3,600 generated records, 2,493 carried an email: `main` delivered it unredacted in 1,250 and the merged head in 0.

**After the merges.** `main` at `d54cd8a`, with this section applied, passes `bun run check` (lint, typecheck and the suite: 2208 pass, 0 fail in 129 files). No issue is open. The docs bot opened two pull requests from these merges, [#790](https://github.com/PunGrumpy/logixlysia/pull/790) (Sentry span linking on the OpenTelemetry page, from 226) and [#804](https://github.com/PunGrumpy/logixlysia/pull/804) (`maxFiles` age for compressed archives, from 231). The advisor checked both against the code and merged them: #790 as `d1d45bd`, checked against `sentry.ts`, where `trace_id` is always set and `span_id` only with a trace id; #804 as `72ca900`, checked against #798's `compressFile` and `archiveRotated`. This session also merged two dependency pull requests: [#723](https://github.com/PunGrumpy/logixlysia/pull/723) (`0f1491a`), which moved `remotion` to 4.0.548 together with `@remotion/cli`, and [#716](https://github.com/PunGrumpy/logixlysia/pull/716) (`8d8c7fa`), ultracite 8. Ultracite 8 needed oxlint 1.97 and test changes for its promise rules. The release pull request ([#763](https://github.com/PunGrumpy/logixlysia/pull/763)) is left for the maintainer.

**Merge notes.** Every pull request merged by squash with the admin bypass the maintainer authorised for this run, after lint, typecheck, the suite, the Elysia `next` and `rc` suites and CodeQL were green on its final head. No human reviewed any of them before they merged. `code/snyk` failed on every head with "Code test limit reached", a quota error, not a finding. CodeRabbit reached its review limit on the other eight pull requests and did not review the later commits of #785, #786 and #799. Nine heads had a `Preview` deployment before they merged. Vercel ignored the build for #788 and #794, which change no docs, so they had none. [#801](https://github.com/PunGrumpy/logixlysia/pull/801) from the other session left `main` red (the `Test` jobs failed at `0fc5838`) until its [#803](https://github.com/PunGrumpy/logixlysia/pull/803) refreshed the declarations snapshot at `3d03c43`. #796 and #798 then merged `main` into their branches as merge commits (`f3122d3` and `139b406`). No branch was force-pushed. #799 merged twenty seconds before its terminal-recording publish job finished; the job passed.

### Deferred findings (vetted, not planned this round)

- **`sizeEnricher` reads `responseBytes` only from a `content-length` header** and does not measure the body, so a response without that header has no `responseBytes`. The enrichers page states the limit. M.
- **Timing tests with a fixed sleep fail on a loaded two-core machine.** `hook-path-thrown-error`, `multiple-instances`, `globToRegExp … bounded time` and the lazy pino test failed in local runs under a load average of 9 to 16, as the bodies of #787 and #788 record, and `hook-path-thrown-error` fails the same way with the source of `main`.
- **On Elysia 2, the HTTP line for a sibling module's `.ws()` route is written by the first module's instance**, not its own. Plan 228's test checks that one line says 101 and does not fix which instance writes it. `main` behaves the same way.
- **With `aot: false`, a wrapped plugin in a sibling group logs nothing.** Left from the seventeenth pass.
- **`withRedaction` does not redact `Map` keys or object keys**, and delivers binary data unredacted. The JSDoc, the docs page and the changeset say so.
- **A `Promise` in meta at a depth of `maxDepth` or more** in `withRedaction`. It was there before plan 232.
- **`store.pino` writes to stdout under the quiet modes.** Likely by design.
- **Left by plan 223.** A fragment before any `?` is not masked, such as `#access_token=` in the OAuth implicit flow. A mask can take a closing `)`, `]` or `}` with the value. The camelCase forms `jsessionId` and `PhpSessId` are not sensitive. Text that holds a `?` but no URL can change for sensitive names. A key named `hasSignature` is masked.
- **Left by plan 231.** The `waiting` set is likely redundant now. On a failed rename, an `onRotationError` that throws makes that write hang; `main` does the same.

### Direction (options for the maintainer, not built)

Direction was the other session's slice this pass. Its options are recorded in its section with plans 240–259.

### Findings considered and rejected

- **An in-memory ring buffer transport**: not worth a new export.

### Not audited this run

Tests, CI, the published artifact, the docs and direction, which were the other session's slices; real vendor backends (Sentry was checked against its documentation only, Loki not at all); Node 22; Elysia 2 beyond the CI suites and the WebSocket suite of plan 228; `packages/bench`, `packages/video` and `apps/elysia`. Every timing in this section comes from a shared two-core machine under load, so compare ratios, not absolute times.

## December 2026 eighteenth pass, second set (240–254): the release workflow, the lockfile version, turbo cache keys, the published declaration files, a subset test run, the home page, docs sentences, a docs check, AI cost, `defineErrors`, OTLP semantic conventions, ClickHouse async inserts, `log.discard()`, `log.fork()`, `request.route`

Written on 2026-12-10 from a read-only audit of this repository at commit `8ef9232`, with the plans stamped at `8d8c7fa`. This is the second of the two sessions the section above describes. It took tests, CI, the published artifact, the docs and direction, as plans 240–254 on branches `improve/p18b-*`. Numbers 255–259 were reserved and not written. The sibling logging library the maintainer named as the reference is named only on the comparison and migration pages, by request. Seven of the fifteen plans build direction options that earlier passes recorded and did not build: 248, 249, 250, 251, 252, 253 and 254.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [240](240-lockfile-refreshed-when-the-version-is-bumped.md) | `bun.lock` records the version `package.json` has, and the release pull request keeps it that way | P3 | S | — | DONE — [PR #791](https://github.com/PunGrumpy/logixlysia/pull/791) — squash-merged as `d604be3` |
| [241](241-release-publishes-from-its-own-job-and-by-version.md) | The release workflow publishes from its own job, and publishes the version npm does not have yet | P1 | M | 240 | DONE — [PR #800](https://github.com/PunGrumpy/logixlysia/pull/800) — squash-merged as `31a49da`; two review rounds, two CodeRabbit findings fixed |
| [242](242-turbo-hash-covers-the-bun-version-and-ci-jobs-keep-their-own-cache.md) | Turbo's task hash covers the Bun version, and each CI job keeps its own Turbo cache | P2 | S | — | DONE — [PR #813](https://github.com/PunGrumpy/logixlysia/pull/813) — squash-merged as `d5d02eb`; two review findings fixed |
| [243](243-published-declaration-files-are-compiled-and-snapshotted.md) | The published declaration files are compiled by a consumer, and their exports are snapshotted | P2 | S | — | DONE — [PR #797](https://github.com/PunGrumpy/logixlysia/pull/797) — squash-merged as `305014f`; snapshot refreshed in [#803](https://github.com/PunGrumpy/logixlysia/pull/803) |
| [244](244-a-subset-test-run-exits-zero.md) | Running a subset of the tests exits 0 when nothing fails, and the coverage gate still applies to the full suite | P3 | S | — | DONE — [PR #809](https://github.com/PunGrumpy/logixlysia/pull/809) — squash-merged as `c497013` |
| [245](245-home-page-says-what-the-code-does.md) | The home page says what the code does | P2 | M | — | DONE — [PR #810](https://github.com/PunGrumpy/logixlysia/pull/810) — squash-merged as `6f25fc5` |
| [246](246-docs-sentences-match-the-code.md) | The docs sentences in ten places match the code | P2 | S | — | DONE — [PR #811](https://github.com/PunGrumpy/logixlysia/pull/811) — squash-merged as `82e9b3a` |
| [247](247-docs-check-names-every-export-and-every-link.md) | The docs check names every runtime export and resolves every link | P2 | M | — | DONE — [PR #815](https://github.com/PunGrumpy/logixlysia/pull/815) — squash-merged as `3131111`; review findings, one CodeQL alert and two CodeRabbit findings fixed |
| [248](248-ai-usage-carries-cost-from-a-price-table.md) | AI usage carries its cost from a price table the caller supplies | P2 | M | — | DONE — [PR #806](https://github.com/PunGrumpy/logixlysia/pull/806) — squash-merged as `e13b080`; review findings fixed |
| [249](249-define-errors-declares-each-failure-once.md) | `defineErrors` declares each failure once | P2 | M | — | DONE — [PR #801](https://github.com/PunGrumpy/logixlysia/pull/801) — squash-merged as `0fc5838`; one review finding fixed |
| [250](250-otlp-records-can-carry-semantic-convention-attributes.md) | OTLP and HyperDX records can carry OpenTelemetry semantic-convention attributes | P2 | M | — | DONE — [PR #795](https://github.com/PunGrumpy/logixlysia/pull/795) — squash-merged as `de55271`; two review rounds |
| [251](251-clickhouse-transport-can-use-async-inserts.md) | The ClickHouse transport can use asynchronous inserts | P2 | S | — | DONE — [PR #802](https://github.com/PunGrumpy/logixlysia/pull/802) — squash-merged as `43885f7`; one review finding fixed, one advisor mistake repaired |
| [252](252-log-discard-drops-the-requests-final-line.md) | `log.discard()` drops the final line of a successful request or job | P2 | M | — | DONE — [PR #805](https://github.com/PunGrumpy/logixlysia/pull/805) — squash-merged as `cab1ab5`; two review findings fixed, tests fixed for Elysia 2 |
| [253](253-log-fork-links-background-work-to-its-request.md) | `log.fork()` runs background work as a job linked to its request | P2 | M | 252 | DONE — [PR #814](https://github.com/PunGrumpy/logixlysia/pull/814) — squash-merged as `3c4bb1c`; three review findings fixed |
| [254](254-records-carry-the-matched-route-pattern.md) | Records carry the route pattern Elysia matched, as `request.route` | P2 | M | 253 (same file) | DONE — [PR #816](https://github.com/PunGrumpy/logixlysia/pull/816) — squash-merged as `43fd4bf`; three review nits fixed |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

The plan files are kept as they were handed out. Where the merged change differs from its plan, most of all for 241, 251 and 252, the review record below says how.

**Review record.** One executor per plan, each on its own `improve/p18b-*` branch, then one independent reviewer per branch before its pull request opened. Executors and reviewers were all the same model family as the advisor. CodeRabbit is the only reviewer of another kind. It reviewed #800, #813 and one head of #815, and reached its review limit on the others. The advisor's notes hold no findings for the reviews of 240 and 243, and this record does not restate them.

- **240.** Two commits. The pinned Bun 1.3.14 never rewrites the workspace version line in `bun.lock`, so a small script writes it after `changeset version`, with a `--check` mode.
- **241.** Two review rounds. Round one found that `changeset publish` created the tag in a job with no git identity, so the step stayed green with no tag. The fix moved tagging and the GitHub release into their own repeatable step, with `changeset publish --no-git-tag`. Round two approved. CodeRabbit then found that a version published from a later commit would be tagged at the commit that set the version, not at the commit that was built. The step now tags the built commit when it publishes, and looks up the version commit on the first-parent history only when it finishes a release an earlier run published. The first run of the new workflow on `main` (`31a49da`) ran the checks in the read-only job, skipped build and publish, and left the existing tag and release alone.
- **242.** One review round, approved. Two findings were fixed before the pull request opened. The Elysia `rc` job installs its own Bun, which turbo cannot see, so its cache key carries the Bun version. The lint leg does not run turbo and skips the turbo cache step. The pull request's Validate run then showed each job saving its own entry and every job hitting the shared package cache. CodeRabbit raised nothing.
- **243.** Two commits. The second fails the test on an exported name whose declaration is gone.
- **244.** One review round, approved. The reviewer showed that `--coverage` still applies the threshold from `bunfig.toml`: a subset run through `bun run test` exits 1 with no failing test.
- **245.** One review round, approved, after the terminal demo was compared with a real run on a pseudo-TTY. One sentence that disagreed with the figure next to it was reworded. Nobody opened the page in a browser. The Vercel preview asks for a login.
- **246.** One review round, approved. Three wording fixes followed. The same pull request changed the banner sample on the startup page.
- **247.** One review round. The check and its messages said "every export" while only runtime exports are read, and both were reworded. The script also gained `~~~` fences, links with a query string, a failure when the surface snapshot yields no name, and a fix hint on every error line. CodeQL then flagged the tag stripping in the heading slug as incomplete sanitization. No docs heading holds a tag, so the stripping was removed. CodeRabbit reviewed that head and found two more. A fence line with an info string closed an open fence, and a heading whose slug equals an id a repeated heading had already taken got the same id twice. Both were fixed and shown on a throwaway page. The heading ids match the built site on all 38 pages.
- **248.** One review round. The declarations snapshot lacked the two new type names, which would have failed CI. The docs said a failed call adds no cost, but a call that finishes with usage is priced whatever its finish reason. A cost too large for a number was written as `Infinity`. The price table was validated on every call. All were fixed. The cost guard has a test that fails without it.
- **249.** One review round, one finding: unknown definition fields were dropped without a word. An unknown field now throws. `is` is no longer a reserved name, and an own `__proto__` key is kept.
- **250.** Two review rounds. The fix commit keeps job and WebSocket records out of the HTTP attributes.
- **251.** One review round, one finding: the docs gave `false` as the default, but ClickHouse 26.2 and later insert asynchronously by default. The option now sends `async_insert=0` when it is `false` and nothing when it is unset, and the docs say so. No live ClickHouse server was used.
- **252.** One review round, two findings. A discard leaked across apps when one `Request` was forwarded to another app, because the set was keyed by the `Request`. It is now keyed by the dispatch. The limit on the hook path had no test. The first head then failed the Elysia `next` and `rc` jobs. Elysia 2 rejects a route's hooks after its handler, and a late `discard()` there still drops the line under `aot: false`, `group()` and `guard()`. The tests were changed, and the suite passed locally on `2.0.0-beta.32` and `2.0.0-rc.7`.
- **253.** One review round. The runtime held up under every probe: no unhandled rejection, correct links for a fork inside a fork and for a fork started after the response, no context leak either way. Three findings were about what the tests pinned. Not waiting for the fork in the `waitUntil` promise, starting `fn` in a later task, and removing the guard around a throwing `waitUntil` all left the suite green. Three tests were added and each of the three source changes now fails one. The changeset gained the sentence about the new required member.
- **254.** One review round, approved. Probes on Elysia 1.4.32 and 2.0.0-rc.7 covered `mount()`, a prefix, an optional parameter, a trailing slash, validation, parse and thrown errors, and two 404 URLs. Every route was the pattern as written and no 404 had a `route` key. Five source changes each failed at least one test: no `rememberRoute` in `derive`, none in `onError`, no redaction of the route, reading the route from the redacted copy of the request, and falling back to the path. Three nits were fixed. The docs and the changeset did not say that a request an `onRequest` hook answers has no route, the skill did not give the Elysia 2 limit, and no test pinned that `redactPatterns` run on the route. Two tests were added. On Elysia 2 a static route and a WebSocket upgrade have no `route`, because Elysia reports none there.

**One advisor mistake.** To reword two unpushed commit messages the advisor ran `git reset --soft origin/main` in the worktrees of 251 and 252. All worktrees of a repository share `refs/remotes/origin/main`, and a fetch elsewhere had moved it past #801. The recommitted branches therefore deleted `defineErrors`. The branch of 251 was already open as #802. It was repaired with a new commit and a merge of `main`, not a force push. The branch of 252 had not been pushed and was rebuilt. A failing declarations test caught it. Every later pull request had its file list checked on GitHub before it merged.

**After the merges.** On `main` at `43fd4bf`, with all fifteen merged, `bun run check` exits 0. The suite ran again outside the turbo cache: 2331 tests pass, with 99.68% of functions and 98.38% of lines covered. The docs check reports 225 links, none broken, and 37 runtime names in 17 subpaths, none missing. No issue is open. The only open pull request is the release pull request, [#763](https://github.com/PunGrumpy/logixlysia/pull/763).

**Merge notes.** Every pull request merged by squash with the admin bypass the maintainer authorised for this run, after lint, typecheck, the suite, the Elysia `next` and `rc` suites and CodeQL were green on its final head. No human reviewed any of them before they merged. `code/snyk` failed on every head with "Code test limit reached", a quota error, not a finding. Capy was out of credits. #809 and #811 merged while their playground smoke job was still running, and #805 while its recording was being posted. #797 and #801 each passed alone and left `main` red together for one commit, because the declarations snapshot of #797 did not hold the names #801 added. #803 fixed it. The docs bot's [#812](https://github.com/PunGrumpy/logixlysia/pull/812), opened from #809, was checked against the code and merged as `4905c42`. GitHub added a `Co-authored-by: mintlify[bot]` trailer to that squash commit. No other commit of this set carries a trailer. No branch was force-pushed.

### Deferred findings (vetted, not planned this round)

- **The publish job still installs and builds while it holds the npm identity.** Building in a job without `id-token` and passing `dist` as an artifact would narrow it further. M.
- **`gh release view` errors are not told apart** in the tag-and-release step. A network or auth failure reads as "no release", `gh release create` then fails, and the run fails closed. S.
- **`scripts/sync-lockfile-versions.ts --check` is not wired into `bun run lint`**, so a hand-edited version line is caught only at release time. S.
- **Exported types are outside the docs check.** 81 type names are exported, and 41 of them are named on no docs page. S per page, M in all.
- **The docs check reads only inline markdown links and `href` attributes.** Reference-style links, HTML or JSX links inside `.mdx`, relative links and heading ids pinned by hand are not read. None occurs today.
- **`.turbo` is never pruned in CI**, so each job's entry grows along its lineage. The repository's cache use was above GitHub's 10 GB limit before plan 242, which lowers what one push adds.
- **Three job ids named `publish` exist across workflows.** The turbo cache key holds the job id and not the workflow, so adding a turbo step to a second one would make two jobs share a key. S.
- **`defineErrors` message functions with an optional parameter**, and a runtime check of what a message function returns. Left by plan 249.
- **`log.discard()` on a WebSocket route** has no test and no docs sentence. Left by plan 252.
- **A context passed to one log call can shadow `parentRequestId` on that line**, as it can shadow `requestId`. `mergeContext` cannot, so the final line keeps the link. Left by plan 253.
- **`redactKeys` cannot remove `request.route`**, as it cannot remove `request.url`. A `redactPatterns` entry that matches part of a route pattern masks that part and changes the grouping value. Left by plan 254.
- **A second plugin instance inside a sub-app is said to receive no record.** The reviewer of plan 254 reported it as older behaviour. The advisor did not reproduce it.
- **The AI cost fields were not checked against a provider's bill.** What `total` holds differs by provider, and the docs call the number an estimate.
- **Timing tests with a fixed sleep fail on a loaded two-core machine.** 95 sites use a fixed sleep. `globToRegExp … two-star segment`, one test in `multiple-instances`, the lazy pino test and one test in `hook-path-thrown-error` failed in local runs under load and passed alone. The first set's section records the same.
- **The home page footer links to the migration page by the sibling library's name.** The link text was there before this pass and plan 245 left the footer alone.

### Direction (options for the maintainer, not built)

- **Audit records**: a tamper-evident, append-only stream for security events, apart from request logs. It needs a storage decision first.
- **Compressed request bodies to adapters** (gzip), for backends that bill by ingested bytes.
- **Sentry issues from error records**, next to the Logs transport that exists.
- **A span-union redactor**, carried over from the seventeenth pass.
- **Binding the npm trusted publisher to a GitHub environment**, with a required reviewer on the publish job. It needs a setting on npm and one on GitHub, both the maintainer's.

### Findings considered and rejected

- **`bun install --lockfile-only` in the version script** (plan 240): the pinned Bun leaves the version line alone, so it would have done nothing in CI.
- **Publishing by the head commit's message**: the old gate. A release pull request merged as a merge commit never published, and a cancelled run was skipped for good.
- **Keying `discard()` by the `Request`**: built, reviewed and replaced, because a forwarded `Request` carried the discard into the other app.
- **An allowlist entry for each export the docs check found unnamed**: the eight names were added to the skill instead.
- **Documenting all 81 exported types in this pass**: a different piece of work from the gap plan 247 closes.

### Not audited this run

The plugin core, the adapters, output and redaction, which were the other session's slices; real vendor backends (ClickHouse and OTLP were checked against documentation and source only); a real serverless platform for `waitUntil`; the real publish path of the new release workflow, which first runs when the next release pull request merges; Node 22; Windows; the docs site in a browser; `packages/bench`, `packages/video` and `apps/playground` beyond what CI runs.

### Maintainer steps

- **The release pull request ([#763](https://github.com/PunGrumpy/logixlysia/pull/763)) is left open.** Merging it publishes to npm. It will be the first real run of the new publish job: `changeset publish --no-git-tag` under trusted publishing, the tag push and `gh release create`. Watch that run.
- **Reply to the two CodeRabbit threads on #800** if a reply is wanted. Both findings are fixed in the merged head and the threads have no reply.
- **Decide on the environment binding** under Direction.

## December 2026 seventeenth pass, second set (210–221): invisible characters in log text, provider keys and private keys, streamed compression, PostHog Logs, Datadog trace ids, a doubled error line, `withRedaction`'s stderr line, a `timestamp` check, compiled README and skill examples, docs facts, a `redactPatterns` match that includes a key

Written on 2026-12-06 from a read-only audit of this repository at commit `bada614`. The maintainer's request was started twice, in two sessions on two machines, as in the sixteenth pass. This session found the other one after that session had opened twelve pull requests, under plan numbers this session had also used and, for three of them, for the same finding. The other session keeps 196–209 and is recorded as the first set below. This session renumbered its plans from 210. It closed its own pull request for the endpoint URL ([#749](https://github.com/PunGrumpy/logixlysia/pull/749)) in favour of the first set's plan 197, dropped its plans for HTTP 413 and for the comparison pages, and reduced two plans to what the first set had left open (210 and 219). It never pushed to a pull request of the other session. Four read-only auditors took four slices: the plugin core; the adapters, output and redaction; tests, CI, the published artifact and the docs; and direction against the sibling logging library the maintainer named as the reference (named only on the comparison and migration pages, by request). The advisor re-ran the adapter and core probes and re-read every cited range before selecting.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [210](210-with-redaction-stderr-line-without-error-content.md) | `withRedaction`'s stderr line names the kind of failure and nothing of the error | P1 | S | first set's 196 | DONE — [PR #773](https://github.com/PunGrumpy/logixlysia/pull/773) — squash-merged as `62c725e`; three review rounds |
| [211](211-log-text-escapes-invisible-characters.md) | Console and file lines escape line separators and bidi controls, and never end in half a character | P1 | S | — | DONE — [PR #747](https://github.com/PunGrumpy/logixlysia/pull/747) — squash-merged as `b7749e3`; two review rounds |
| [212](212-auto-redact-masks-vendor-keys-and-private-keys.md) | `autoRedact` masks well-known API key formats and PEM private keys in free text | P1 | M | — | DONE — [PR #778](https://github.com/PunGrumpy/logixlysia/pull/778) — squash-merged as `173bc02`; three review rounds and one CodeRabbit finding |
| [213](213-rotated-log-is-compressed-as-a-stream.md) | A rotated log file is compressed as a stream, not read into memory | P2 | M | — | DONE — [PR #764](https://github.com/PunGrumpy/logixlysia/pull/764) — squash-merged as `03183a0`; one review round |
| [214](214-posthog-logs-transport.md) | `logixlysia/posthog` can send logs to PostHog Logs, not only as events | P2 | M | — | DONE — [PR #766](https://github.com/PunGrumpy/logixlysia/pull/766) — squash-merged as `681bbab`; one review round, three findings fixed |
| [215](215-datadog-logs-carry-trace-and-span-ids.md) | Datadog logs carry the trace and span ids where Datadog looks for them | P2 | S | 214, first set's 205 | DONE — [PR #776](https://github.com/PunGrumpy/logixlysia/pull/776) — squash-merged as `2374f0e`; one review round, three findings fixed |
| [216](216-docs-pino-placeholders-and-three-sentences.md) | The pino page, the placeholder tables and three sentences say what the code does | P2 | S | — | DONE — [PR #748](https://github.com/PunGrumpy/logixlysia/pull/748) — squash-merged as `e3578f8`; two review nits fixed |
| [217](217-readme-and-skill-snippets-are-compiled.md) | The README and the shipped skill are compiled in CI, and the skill documents the newer options | P2 | S | — | DONE — [PR #770](https://github.com/PunGrumpy/logixlysia/pull/770) — squash-merged as `ab18363`; one review round |
| [218](218-sibling-module-error-logged-once.md) | An error in a second module's route is logged once, not twice | P2 | M | — | DONE — [PR #777](https://github.com/PunGrumpy/logixlysia/pull/777) — squash-merged as `3af2648`; two review rounds, one design dropped |
| [219](219-wrong-typed-timestamp-fails-at-startup.md) | A `timestamp` option with the wrong type fails at startup | P2 | S | first set's 198 | DONE — [PR #771](https://github.com/PunGrumpy/logixlysia/pull/771) — squash-merged as `68dda04`; one review nit declined |
| [220](220-shape-lists-and-the-posthog-mapping.md) | The lists of what `autoRedact` masks, the comparison rows and the PostHog mapping match the code | P3 | S | 212, 214 | DONE — [PR #780](https://github.com/PunGrumpy/logixlysia/pull/780) — squash-merged as `a371bbb`; one review round, five wording findings fixed |
| [221](221-redact-patterns-match-across-a-masked-key.md) | A `redactPatterns` match that includes a key is still masked, and a private key block ends only on a private key end line | P1 | M | 212 | DONE — [PR #783](https://github.com/PunGrumpy/logixlysia/pull/783) — squash-merged as `ce95d25`; two review rounds, one leak fixed |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

The plan files are kept as they were handed out, except for one sentence removed from plan 221: it named a word-boundary pattern as failing, and that pattern masks the secret before and after the change. Where the merged change differs from its plan, most of all for 210, 212, 218 and 221, the review record below says how. Priority and effort in this table are the advisor's; the headers of 211 to 214 and 218 keep the planner's first estimate, which differs.

**Review record.** One executor per plan in its own worktree. The advisor re-ran lint, typecheck, the build and the full suite on every branch and read every source hunk before a branch was pushed. One independent reviewer with no history of the work reviewed each branch against its plan, read-only, for at most three rounds; small findings were fixed by the advisor and larger ones by a fix executor in the same worktree. The reviewer came from another model family than the executors, except while its quota was used up: the last rounds of 212 and 218 and the one round of 220 came from the executors' own family, which is weaker evidence than a cross-family review. After the merges, one reviewer of each family read #776, #777 and #778 again, and plan 221 came out of that. Nearly every first round came back with changes.

- **210.** Three rounds. The first, on the plan as written, found the fallback printed the raw error. The second asked for the model load to be reported apart from a failed record, for the error's `name` to be read through a guard and for the stderr branch to be wrapped, because a hostile `name` or a throwing `console.error` rejected the queue. The work was then rebuilt on `main` as a follow-up to the first set's plan 196. The third round compared record handling with `main` on 16 paths, ran 17 hostile errors and 15 payloads that must not leak, and found one false sentence: a failed load is kept "for the life of this transport", not "until the process restarts".
- **211.** Two rounds. The first found that the JSON console and file lines were left out; the change was widened to them. The second asked for a guard so that text without any of the characters is not scanned twice. The advisor's own mistake: the changeset and the pull request body at first held the raw U+2028 and U+2029 characters where the escape text was meant. CodeRabbit flagged it and both were corrected before the merge.
- **212.** Three rounds. The first found that the email and card rules ran before the key rules and cut a key in two (5,958 of 60,000 strings in a fuzz). The fix moved the JWT and bearer and basic rules ahead of them. The second round showed that this order regressed text with no key in it (879 of 298,050 outputs showed more than `main`), that a caller's `redactPatterns` could cut a key, that the fast path was slower, that a private key's end line stayed, that the docs said "Slack" where only four token prefixes are matched, and that the tests held literal key headers. A second fix round restored the old order, ran the key rules before the caller's patterns and made the later rules accept the marker. The third round approved with six findings that could follow; the advisor fixed four before the merge: a JWT that swallowed a `Bearer` word glued after it, short messages 1.9 to 2.7 times slower, and two wording errors. GitGuardian then flagged a synthetic JWT literal in two test commits, and the commits were rewritten so the token is built at run time. CodeRabbit found that a short first credential before a second scheme word stayed visible; that was fixed with two tests. No model reviewed those last commits: they rest on the tests, a differential probe of 300,000 strings against `main`, CodeRabbit and CI.
- **213.** One round, changes fixed in a second commit and proved by tests. A second round did not run.
- **214.** One round, three findings fixed, among them the order in which `service.name` is resolved. A second round did not run. The endpoint, the header and the two attribute names were checked against PostHog's Logs documentation, not against a live project. The plan says a log whose user field resolves to nothing is linked to no one. The merged transport sends a top-level `posthogDistinctId` or `sessionId` from the log's own meta unchanged in that case, and the adapter page says so.
- **215.** One round, three findings fixed: a valid `context.trace_id` left a stale top-level `span_id` from the record beside it, two tests were missing and one docs list lacked the PostHog Logs transport. The plan was corrected before it was executed, because the first set's plan 205 renamed the enricher's field to `parent_span_id`. The attribute names and the hex format were checked against Datadog's documentation, not against a live account.
- **216.** Approved with two nits, both fixed. The first set dropped two rows of its own plan 206 because this pull request had corrected them on `main` first.
- **217.** One round: the skill's file-output example lacked `logFilePath`, and one commit sentence was inaccurate. After the first set's docs pull request merged, the branch was rebased, the `waitUntil` text it then duplicated was removed and two commit messages were reworded.
- **218.** Two rounds. The first found a regression: with ownership keyed by the `Request`, an app that forwards the same `Request` to another app's `handle()` lost its own line. A fix round keyed ownership by the dispatch's `set.headers` and also took the line in the later instance's `derive`, to cover an `onError` registered before that instance. The second round found that this early claim loses the line altogether in eight layouts, when an error hook registered before the later plugin throws, rethrows or answers something that cannot be serialized, or an earlier `afterResponse` throws. The early claim was removed. An error such a hook answers keeps its two lines, as before. CodeRabbit reviewed the final head and raised nothing. The layout with a throwing `afterResponse` has no test in the suite, because the test runner fails on the hook's uncaught error; it was checked with a probe. The review after the merge found one false sentence in the changeset: it said an error thrown before the handler, such as a body that fails to parse or a failing `derive`, still got two lines, and it gets one. [#782](https://github.com/PunGrumpy/logixlysia/pull/782) (`21306fa`) corrected the entry before it was published and added two tests that fail on the source before #777. No reviewer read #782; CodeRabbit raised nothing on it.
- **219.** Reduced to `timestamp` and `timestamp.translateTime`. On `main` a `translateTime: true` dropped every request line. Approved with one nit that was declined: an array or a `Date` still passes the object check, as it did before.
- **220.** Written after 212 and 214 merged. One round: two findings to fix and two nits, all on wording. The short lists now say PEM, because a PGP private key block is not matched, and the other library's destinations cell names both PostHog modes. CodeRabbit asked that "credentials" be made exact. The lists now name URL passwords and the two schemes, and the configuration page, outside the plan's scope, gained the rule for `Bearer` and `Basic` values, checked with a nine-input probe. A second round did not run. The other library's PostHog default was read in its public source and in the installed package.
- **221.** Written after the merges. The same-family review after the merge of #778 found a regression: with keys masked before the caller's patterns, a pattern that covers a key and the text beside it, such as an AWS access key id and its secret, no longer matched, and the secret was logged where the last release masked it. A late second-round report on 212's old head added that an end line of another label closed a private key block. The executor stopped twice on its own targets. The first stop was a fuzz count that turned out to measure the built-in rules running after the caller's patterns, as in the last release; the advisor kept that order and narrowed the target. The second was a speed threshold of 10%. The shape that crossed it most often is text made of many small private key blocks with no caller pattern: about 0.1 ms more at 64 KiB, and 0.2 to 0.5 ms more at 1 MiB (1.05 to 1.18 times). Other shapes crossed it in one run and not in the next. The advisor accepted it. Two cross-family rounds. The first found a leak in the fix: in text with a key a pattern ran once more over the masked result, so one that matches the marker's own text wrote a marker inside a marker and the Bearer and JWT rules logged the rest of the value. It also found that the docs claimed more than the code does for text without a key, and two untested branches. The advisor made the patterns run in order over spans, never on their own markers, reworded the three texts and added four tests. The second round found nothing, and the head it read is the head that merged. A fuzz of 300,000 strings gave the same counts on Bun 1.3.14 and 1.4.5.

**After the merges.** `main` at `ce95d25`, with this section applied, passes lint, typecheck, the build and the suite (1896 pass, 0 fail). No issue is open. The docs bot opened three pull requests from these merges: [#768](https://github.com/PunGrumpy/logixlysia/pull/768) and [#769](https://github.com/PunGrumpy/logixlysia/pull/769) were checked sentence by sentence against the code and merged, and [#779](https://github.com/PunGrumpy/logixlysia/pull/779) was closed because plan 220 had changed the same row.

**Merge notes.** Every pull request merged by squash with the admin bypass the maintainer authorised for this run, after lint, typecheck, the suite, the Elysia `next` and `rc` suites and CodeQL were green on its final head. No human reviewed any of them before they merged. The `Main` ruleset requires CodeQL and a `Preview` deployment, not those checks, and the bypass skipped the deployment on eight merges: none was created for the merged heads of #747, #764, #770, #777, #778 and #782, and on #766 and #773 it finished after the merge. #783 had its deployment before it merged. Ten of the twelve plan heads hold commits made after the last review round, mostly the fixes for that round's findings; only #771 and #783 merged as reviewed. Those commits rest on the advisor's gates, CI and, where it ran, CodeRabbit, which reached its review limit before the last commit of #780. After the merges two reviewers, one of each family, read #776, #777 and #778 again, because their fix commits had merged unreviewed. #776 was found sound, with one nit that is under deferred findings. #777's source was found sound and its changeset was corrected in #782. #778 had the regression that plan 221 fixes. Snyk Code did not run on the merged heads of #778, #780, #782 and #783, because its quota was used up, and #776 merged eleven seconds before its playground smoke job finished; the job passed. GitGuardian's incident for the two rewritten test commits of #778 stays open in its dashboard until the maintainer resolves it there; the token was synthetic. Each branch was rebased onto `main` and re-gated before it was pushed. This section merged in two pull requests, #781 and a correction after a last reading of the decision log by a reviewer of the other family. Neither had a `Preview` deployment or a Snyk Code run, and CodeRabbit reached its review limit before the last commit of #781. Of its ten findings on #781, three were taken; seven ask to rewrite plan files to match what merged and were declined. The release pull request ("Version Packages", [#763](https://github.com/PunGrumpy/logixlysia/pull/763)) and the dependency pull requests were left for the maintainer.

### Deferred findings (vetted, not planned this round)

- **The hook path writes its line too early.** With `aot: false`, and inside `group()` or `guard()`, the plugin writes the line in its own `afterHandle`. The line misses a status a later hook sets, and under sampling a 5xx can vanish. A streamed handler is logged before its body runs, so a generator that fails after its first chunk is logged `INFO 200`. With `useAsyncLocalStorage`, `useLogger()` in a hook registered after the plugin writes nothing. Deferred since the fifteenth pass; M, and every fix moves when a line is written on a path earlier passes tuned.
- **A WebSocket upgrade is logged as 200**, not 101: Elysia hands the wrap a placeholder response. S; changes an output value.
- **A tail-rescued record shows the logged objects as they were when the request ended**, not when they were logged, because the buffer keeps them by reference. Not checked again after the first set's plan 208.
- **The access line copies the context and then deep-merges it with itself.** Not measured. S.
- **Left by plan 218.** In a compiled app an error answered by an `onError` registered before a later module's plugin is still logged twice, and so is an error thrown after an earlier hook replaced `set.headers` with a new object, because the line's owner is looked up by that object. With an `onError` registered after that plugin that answers a `Response` with another status, the one line left says 500 while the client gets the other status; the line that was removed was the only one that carried it. With such an `onError` that answers another status, the real error line keeps the error's own status. With `aot: false`, a 404, a HEAD or an OPTIONS request in a sibling-only app, and a request whose earlier `afterResponse` throws, log nothing. A `resolve` that answers in the second module logs two lines with `aot: true`. A plugin instance shared by an app and the app it forwards to logs only the inner dispatch. Apart from that status, which the removed line carried, none is new; each needs a hook that runs before the later plugin's, which Elysia does not give a deduplicated instance.
- **Left by plan 212.** One bearer or basic token that holds more than about 459,000 markers (4.6 MB) is left unmasked on Bun 1.3.14, because the regex engine stops matching; a plain loop over the token would remove the limit. A scheme word glued after a word character (`id=7Basic …`) is not matched, as on `main`. A value glued to a key with no separator keeps its tail (`[REDACTED]@corp.com`, the last octets of an address). A key that follows a letter, a digit, `_` or `-` is not masked. `-----BEGIN PGP PRIVATE KEY BLOCK-----` is not masked. A 20-character slug after `sk-proj-` or `sk-ant-`, and a run of capitals after `AKIA` or `ASIA`, can be false positives. A key body survives after a malformed begin header with four dashes. The check on short text costs about 20 ns more per string (a UUID about 20% slower, `/api/v1/users/12345` about 25%, on Bun 1.3.14).
- **Left by plan 221.** The built-in value patterns still run after the caller's patterns, on text where the caller's matches are already masked, as in the last release: a pattern that masks only the word `Bearer` or `Basic`, the `@` of an email or the `://` of a URL takes away what the built-in pattern looks for. The configuration page says so. When a caller's pattern masks a URL's user name together with a key, the host after the `@` is printed, where the email rule used to take it with the password; the password is still masked (3 of 300,000 fuzz strings). Two overlapping caller patterns mask more in text that holds a key than in text without one. Text with keys and no caller pattern costs up to 0.5 ms more per MiB.
- **Left by plan 214.** An API key with a character that is not valid in a header makes `fetch` throw a `TypeError` whose message holds the value. This is true of every adapter, not only the new transport. S.
- **Left by plan 215.** Not exercised against a live Datadog account. The Sentry adapter still sends no `span_id`. A `span_id` the caller logs at the top level of a record together with the request's own `trace_id` is dropped with the others, so that line links to the trace and not to the caller's span; keeping it when the two trace ids are equal is S.
- **Left by plan 219.** These options are still not checked when the plugin is created: `disableFileLogging`, `disableInternalLogger`, `disableWebSocketLogging`, `logQueryParams`, `logErrorPayload`, `logFileMode`, `logDirMode`, `showContextTree`, `showStartupMessage`, `startupMessageFormat`, `useColors`, `service` and `contextDepth`. S each; one plan.
- **`withRedaction` delivers the record as it is after the model ran**, not as it was logged: the meta is held by reference until then. The first set's plan 208 fixed the time; the content is still late. M.
- **`withRedaction` redacts one record at a time**, about 45 records a second with a 20 ms model in the audit's probe. The first set lists the same ground. M.
- **Credentials in the query string of a URL in free text are not masked**, and `signature`, `sig`, `x-amz-signature` and `sessionid` are not sensitive key names. M; the risk is false positives and time on the redaction path.
- **The Sentry adapter types any integer-valued number as `integer`**, including values beyond int64. Low confidence: Sentry's limit was not checked.
- **Loki label names are not checked** when the transport is created; also in the first set's list.
- **Workflow files.** The audit's findings on the release workflow's publish gate and on the lockfile version were not planned, because this session's token cannot push workflow changes. The first set lists the lockfile too.

### Direction (options for the maintainer, not built)

- **`log.discard()` and `log.fork()`**: drop the access line of a request from inside the handler, and a child logger for work that outlives the request. Both change the request-scoped logger's surface.
- **Cost fields in the AI middleware**, from a price table the caller supplies.
- **An error catalog**: named errors with a status, a level and a fix hint, declared once.
- **OpenTelemetry semantic conventions** for the HTTP fields the OTLP adapter sends, behind an option, since it renames attributes.
- **ClickHouse async inserts** as an option of that adapter.
- **A span-union redactor**: find every rule's matches on the same text and mask the union of their spans. Plan 212's review showed that no fixed order of rules is right for every string; the rules now tolerate each other's marker instead, which is smaller and leaves the edge cases listed above. Plan 221 did it for the key rules and the caller's patterns. The other built-in value patterns still run in a fixed order after them.

### Findings considered and rejected

- **Taking a later module's line in its `derive`** (plan 218): built, reviewed and removed. It trades a doubled line for a lost one.
- **Checking every remaining option's type in plan 219**: the first set had just shipped four checks, and one more change to the same function in the same hour would only have conflicted. The list is under deferred findings.
- **A second pull request for the endpoint URL and for HTTP 413**: the first set's plans 197 and 209 cover them.

### Not audited this run

Elysia 2 behaviour beyond the CI suites; Node 22; real vendor backends (PostHog and Datadog were checked against their documentation only); `packages/bench`, `packages/video` and `apps/elysia`; the terminal-recording and docs-redeploy workflows; `extensions/banner.ts` and `pino-key-mask.ts` in depth; Linux for the changes to the plugin core, which ran here on macOS and in CI.

## December 2026 seventeenth pass, first set (196–209): silent failures, a leaked endpoint URL, startup checks, OTLP URLs, globs, thrown responses, WebSocket ids, Datadog tags, the caller's span, logged time, HTTP 413, eight docs facts

Generated by the improve skill on 2026-12-06 from a read-only audit of this repository at commit `bada614`. The maintainer's request was started twice, in two sessions on two machines, as in the sixteenth pass. The two sessions found each other after this one had opened its first twelve pull requests. This session keeps the numbers 196–209; the other session renumbers its plans from 210 and records them in its own section. It closed its own pull request for the endpoint URL in favour of plan 197 and left HTTP 413 and the comparison pages to this set. Four read-only auditors took the same four slices as before: the plugin core; the adapters, output and redaction; tests, CI, the published artifact and the docs; and direction against the sibling logging library the maintainer named as the reference (named only on the comparison and migration pages, by request). The advisor re-ran every probe and re-read every cited range before selecting. About 29 findings came back; 14 became plans.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [196](196-with-redaction-reports-failures-without-on-error.md) | `withRedaction` reports a failure on stderr when it has no `onError` | P1 | S | — | DONE — [PR #750](https://github.com/PunGrumpy/logixlysia/pull/750) — squash-merged as `c4f4478` |
| [197](197-failed-send-does-not-print-the-endpoint-url.md) | A failed send does not print the endpoint URL | P1 | S | — | DONE — [PR #751](https://github.com/PunGrumpy/logixlysia/pull/751) — squash-merged as `28335e8` |
| [198](198-auto-redact-and-three-more-options-checked-at-startup.md) | `autoRedact` and three more options are checked when the plugin is created | P1 | S | — | DONE — [PR #752](https://github.com/PunGrumpy/logixlysia/pull/752) — squash-merged as `b9444cd` |
| [199](199-otlp-and-hyperdx-accept-a-full-logs-url.md) | The OTLP and HyperDX adapters accept an endpoint that already ends in `/v1/logs` | P2 | S | — | DONE — [PR #753](https://github.com/PunGrumpy/logixlysia/pull/753) — squash-merged as `a6e9c51` |
| [200](200-trailing-globstar-matches-the-base-path.md) | A path glob that ends in `/**` matches its base path | P2 | S | — | DONE — [PR #754](https://github.com/PunGrumpy/logixlysia/pull/754) — squash-merged as `545d66a` |
| [201](201-thrown-response-is-logged-as-a-response.md) | A thrown `Response` is logged as a response | P2 | S | — | DONE — [PR #755](https://github.com/PunGrumpy/logixlysia/pull/755) — squash-merged as `8f91949`; one review nit fixed |
| [202](202-websocket-lines-carry-the-upgrade-requests-id.md) | WebSocket lifecycle lines carry the upgrade request's id | P2 | S | — | DONE — [PR #756](https://github.com/PunGrumpy/logixlysia/pull/756) — squash-merged as `155f3be` |
| [203](203-ai-middleware-counts-an-interrupted-stream.md) | The AI middleware counts an interrupted stream as a failed call | P3 | S | — | DONE — [PR #757](https://github.com/PunGrumpy/logixlysia/pull/757) — squash-merged as `7360321` |
| [204](204-datadog-reads-dd-env-dd-version-and-dd-tags.md) | The Datadog adapter reads `DD_ENV`, `DD_VERSION` and `DD_TAGS` | P3 | S | — | DONE — [PR #758](https://github.com/PunGrumpy/logixlysia/pull/758) — squash-merged as `b4db316`; one review nit fixed |
| [205](205-traceparent-records-the-callers-span-as-the-parent.md) | `traceparentEnricher` records the caller's span as `parent_span_id` | P2 | S | — | DONE — [PR #759](https://github.com/PunGrumpy/logixlysia/pull/759) — squash-merged as `7b38aec`; renames an output field |
| [206](206-docs-jobs-wait-until-formatting-and-module-instances.md) | The docs say what failed jobs, `waitUntil`, a module's own instance and a bundled app do | P2 | S | — | DONE — [PR #760](https://github.com/PunGrumpy/logixlysia/pull/760) — squash-merged as `fe3f7f9`; one review round, two sentences corrected |
| [207](207-comparison-and-migration-pages-name-the-missing-options.md) | The comparison and migration pages cover route filters, redaction, `waitUntil` and the level floor | P3 | S | — | DONE — [PR #761](https://github.com/PunGrumpy/logixlysia/pull/761) — squash-merged as `d4c5909` |
| [208](208-replayed-and-redacted-records-keep-the-time-they-were-logged.md) | A replayed or redacted record keeps the time it was logged | P2 | M | 196, 197 | DONE — [PR #767](https://github.com/PunGrumpy/logixlysia/pull/767) — squash-merged as `c76e659`; two review rounds, four findings fixed |
| [209](209-a-413-splits-the-batch-instead-of-losing-it.md) | An adapter that gets HTTP 413 splits the batch instead of losing it | P2 | M | 197, 208 | DONE — [PR #772](https://github.com/PunGrumpy/logixlysia/pull/772) — squash-merged as `3c646bf`; one review round, three findings fixed |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

**Review record.** One executor per plan in its own worktree, twelve in three batches of four and then the two that depended on earlier merges. The advisor read every source hunk and the riskiest test files before a branch was pushed, and each executor ran lint, typecheck, the build and the full suite on its branch. An independent reviewer with no history of the work reviewed all fourteen branches against their plans. Nine were approved with no finding, two with one nit each, and three came back with changes.

- **201.** The helper the plan named fixed only a thrown `Response` below 400. A second condition in `index.ts`, the branch that sent an answered throw of 400 or above to the error line, had to change too; the plan allowed a second spot in that file. The advisor traced every kind of thrown value through both conditions: only a thrown `Response` changes path. With `aot: false` Elysia itself sends a thrown `Response` with an empty body, plugin or not, so that test asserts no body. The reviewer's nit, a doc comment that still called every other thrown value an error, was fixed.
- **206.** The reviewer ran a probe against the sentence "a job that throws always writes its `ERROR` line": with an `ERROR` head rate of 0 nothing is written. The sentence now says the line is head sampled and filtered like any other. A second sentence on the usage page, which promised a module its own `log`, contradicted the new paragraph and was qualified. The two formatting rows of this plan were dropped from the branch, because [#748](https://github.com/PunGrumpy/logixlysia/pull/748) from the other session had corrected them on `main` first.
- **204.** One nit, a doc comment that named only the `tags` option, fixed. The order of precedence (`DD_TAGS`, then `DD_ENV` and `DD_VERSION`, then the option) was chosen here and not checked against the vendor's agents.
- **205.** Ships as a minor version because it renames an output field: a query that read `context.span_id` from this enricher must read `context.parent_span_id`. There is no option for the old name. One commit to revert if the maintainer prefers an opt-in.
- **208.** Two rounds. The first found four things: every transport of one record was handed the same `Date` object, so a transport that changed it changed it for the next one; `createMemoryTransport` ignored the logged time; the text console line and the text file line had no test for a replayed record; and one test bounded the time with a window a loaded machine could miss. All four were fixed and the second round approved. The plan named the wrong file for the `Transport` type, which lives in `src/types/config.ts`; the first executor stopped on it, the plan was corrected and a second executor ran it. After [#773](https://github.com/PunGrumpy/logixlysia/pull/773) from the other session rewrote `src/desertant.ts`, `main` was merged into the branch and the logged time was carried through the new queue. That merge commit was checked by the advisor and the full suite, not by the reviewer.
- **209.** One round, three findings fixed: the count a part reports as rejected is bounded by the size of that part, an empty `detail` from one half no longer hides the other half's, and the adapters page and the doc comment say what `rejected` holds after a split. The response status is put on the error as a non-enumerable property, so it is not printed with the error. A second round did not run, because the reviewer's quota ran out. The three fix commits and the merge of `main` were checked by the advisor and the full suite only.
- **197.** A timeout and a caller abort are reported the same way as a network failure, as `request failed (TimeoutError)`, because the runtime's error is no longer passed on. One existing assertion that expected the `cause` was changed.
- **202.** The id is kept in a `WeakMap` beside the open-time map and is released with the socket. The executor also ran the WebSocket suite against `elysia@2.0.0-beta.32`, where the request is on the socket and not on `ws.data`.

**After the merges.** `main` at `6e9fccc`, with this set, the other session's pull requests up to #773 and the bot pull requests merged: lint, typecheck and build exit 0, 1827 tests pass in 125 files. No issue was open at the start of the run or at the end. The docs bot opened three pull requests from these merges; each was checked against the code and merged: [#762](https://github.com/PunGrumpy/logixlysia/pull/762) (a failed send never carries the endpoint URL, plan 197), [#765](https://github.com/PunGrumpy/logixlysia/pull/765) (a thrown `Response`, plan 201) and [#774](https://github.com/PunGrumpy/logixlysia/pull/774) (the logged time in the MongoDB example and the `{now}` rows, plan 208). The release pull request [#763](https://github.com/PunGrumpy/logixlysia/pull/763) and two dependency pull requests were left open for the maintainer.

**Merge notes.** Every pull request merged with lint, typecheck, the suite and the Elysia `next` and `rc` suites green on its final head, by squash with the admin bypass the maintainer authorised for this run. No human reviewed any of them before they merged. No branch was force-pushed: a review fix went on top as a new commit, and one branch that had not been pushed yet was rebased once. Pull requests were opened while the independent review ran and merged only after its verdict. CodeRabbit ran out of free reviews before the first pull request. `__tests__/plugin/hook-path-thrown-error.test.ts` failed once on a loaded two-core machine and never in CI; it waits a fixed 30 ms for a hook Elysia runs after the response.

### Deferred findings (vetted, not planned this round)

- **The OpenTelemetry API is not found in a bundle** (`src/helpers/otel-api.ts` resolves `@opentelemetry/api` with `createRequire`). A fallback through the global registry the API installs would cover an ESM bundle without `node_modules`; plan 206 documents the limit. Needs a test against the real package, which this repository does not install. M.
- **The published `index.d.ts` fails under `skipLibCheck: false`** with TS2344 on `LogixlysiaSingleton<TFields>`. Low impact: most projects skip library checks. S to M.
- **`bun.lock` records the package at 6.15.0** while `package.json` says 6.16.0, and `release.yml` never refreshes the lockfile. The same finding as the sixteenth pass, one version later. The publish path cannot be tested end to end from a pull request, so it is left for the maintainer. S.
- **Loki label names are not checked when the transport is created.** The vendor's rule for a label name was not verified. S.
- **`withRedaction` has no per-call timeout**, and it redacts the message and the meta of one record in series. M.
- **A client can choose its own request id.** There is no `requestId.trustHeader` option to ignore an inbound header. S; changes a default if it is ever turned on.
- **Every 5xx is retried**, including `501` and `505`, which will not succeed on a retry. S.
- **Request bodies are never compressed**, and `OTEL_EXPORTER_OTLP_COMPRESSION` is ignored. A global `CompressionStream` would avoid the `node:zlib` limit of a CommonJS bundle. M.
- **A job name is percent-encoded on its lines** (`src/utils/synthetic-request.ts`), so a name with a space reads as `%20`. S.
- **A module's own instance under a root instance is dropped by Elysia's plugin deduplication.** Plan 206 documents it. A per-instance seed on route-scoped hooks might make the module's instance win; a spike, not a plan. M.
- **Left by this pass's work**: the Datadog precedence of plan 204 is unverified against the vendor; `createMemoryTransport` keeps the `Date` it is given without copying it (plan 208); a second fault during a 413 split reports the whole batch as `send-failed` (plan 209); `MemoryRecord.timestamp` and `LogEntry.timestamp` fall back to the clock when a caller passes no time.

The sixteenth pass's deferred `mount()` with `aot: false` item did not reproduce in a simple layout on `bada614`. Its 413 and `withRedaction` timestamp items are plans 209 and 208. Plan 196 printed the raw error on stderr, which for a failed redaction or delivery can carry text of the record; [#773](https://github.com/PunGrumpy/logixlysia/pull/773) from the other session replaced that line with one that names the kind of failure and nothing of the error.

### Direction (options for the maintainer, not built)

- **An opt-in for plan 205 instead of a default**, if a dashboard somewhere reads `context.span_id` from the traceparent enricher. The change is one commit.
- **Byte caps per request**, per vendor, in front of plan 209's split. They make a 413 rarer and do not replace the split.
- **Trace ids where Datadog reads them**, now that `parent_span_id` and `span_id` mean different things. The other session has this planned after plans 204 and 205.

### Findings considered and rejected

- **Splitting `src/index.ts`**: no payoff a user can observe, and every open branch touches it.
- **Passing the logged time as a key in `meta`** (plan 208): every record would gain a field in every backend. An optional fourth argument reaches only transports that ask for it.
- **Sizing a request in bytes before sending** as the whole fix for plan 209: each vendor's limit differs and none is documented in this repository; a 413 is the backend's own answer.
- **An option to keep `span_id` in plan 205**: two names for one wrong value.

### Not audited this run

Elysia 2 behaviour beyond the CI suites and the WebSocket suite of plan 202; Node 22; real vendor backends and their documentation; `examples.mdx` and parts of `faq.mdx` and `configuration.mdx`; the terminal-recording and docs-redeploy workflows; `packages/bench`, `packages/video` and `apps/elysia`; `pino-key-mask.ts` and `extensions/banner.ts` in depth. The reference's name also appears in the docs navigation and the site footer as the label of the migration page (`apps/docs/components/home/footer.astro`, `apps/docs/blume.config.ts`, `apps/docs/content/meta.ts`, `docs.json`); those were left as the maintainer wrote them.

## December 2026 sixteenth pass, second set (186–195): named adapter options, Loki, `withRedaction`, startup checks, enrichers, the hook path inside a group, five docs facts

Generated by the improve skill on 2026-12-04 from a read-only audit of this repository at commit `f5d2b041`. The maintainer's request was started twice, in two sessions on the same checkout. The other session wrote plans 181–185, records them in its own section of this index, and owns issue [#711](https://github.com/PunGrumpy/logixlysia/issues/711). This session saw those plans before it wrote its own, took a disjoint set numbered 186–195, and told the other session which files it would touch. Its four read-only auditors took the same four slices: the plugin core; the adapters, output and redaction; tests, CI, the published artifact and the docs; and direction against the sibling logging library the maintainer named as the reference (named only on the comparison and migration pages, by request). The advisor re-ran the auditors' probes and re-read every cited range before selecting. The run was not interactive. Each plan was executed on its own branch with atomic commits and no attribution, reviewed, and squash-merged with the admin bypass, and every delegate ran on the Devin provider. Baseline at `f5d2b041`: lint, typecheck and build exit 0, 1618 tests pass in 116 files.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [186](186-sentry-and-loki-named-options-win.md) | The named options of the Sentry and Loki adapters are not replaced by a generic bag or a default | P2 | S | — | DONE — [PR #725](https://github.com/PunGrumpy/logixlysia/pull/725) — squash-merged as `a8c6d36d` |
| [187](187-loki-token-auth-and-push-url.md) | The Loki adapter authenticates with a token alone and accepts a full push URL | P2 | S | 186 | DONE — [PR #733](https://github.com/PunGrumpy/logixlysia/pull/733) — squash-merged as `b27229d4` |
| [188](188-adapters-default-service-from-record.md) | The Datadog and Loki adapters name the service after the plugin's `service` when they have no name of their own | P2 | S | 187 | DONE — [PR #741](https://github.com/PunGrumpy/logixlysia/pull/741) — squash-merged as `cb05411a`; one review round |
| [189](189-with-redaction-default-depth-covers-error-causes.md) | `withRedaction` redacts the whole error the plugin logs at its default depth | P1 | S | — | DONE — [PR #724](https://github.com/PunGrumpy/logixlysia/pull/724) — squash-merged as `9e7be312` |
| [190](190-with-redaction-bounds-concurrent-model-calls.md) | `withRedaction` runs a bounded number of model calls at once for one record | P2 | S | 189 | DONE — [PR #729](https://github.com/PunGrumpy/logixlysia/pull/729) — squash-merged as `d604fd2f` |
| [191](191-redact-keys-and-custom-format-checked-at-startup.md) | A `redactKeys` or `customLogFormat` of the wrong type is rejected when the plugin is created | P2 | S | — | DONE — [PR #728](https://github.com/PunGrumpy/logixlysia/pull/728) — squash-merged as `9a79eaee` |
| [192](192-async-enricher-is-reported.md) | An enricher that returns a promise is reported instead of ignored | P2 | S | — | DONE — [PR #727](https://github.com/PunGrumpy/logixlysia/pull/727) — squash-merged as `ff9e05d3` |
| [193](193-hook-path-thrown-error-gets-its-line.md) | A request that throws is logged when the plugin is mounted inside `group()` or `guard()` | P1 | M | — | DONE — [PR #731](https://github.com/PunGrumpy/logixlysia/pull/731) — squash-merged as `01ed0790`; one review round, two fix rounds; one accepted limit |
| [194](194-docs-say-what-ip-query-and-the-request-boundary-do.md) | The docs say what `ip`, `{query}` and the request boundary do, and the skill example compiles | P2 | S | — | DONE — [PR #726](https://github.com/PunGrumpy/logixlysia/pull/726) — squash-merged as `f604dc02` |
| [195](195-deployment-enricher.md) | A `deploymentEnricher` stamps the environment, version, commit and region on every request line | P3 | S | — | DONE — [PR #730](https://github.com/PunGrumpy/logixlysia/pull/730) — squash-merged as `f12d611d` |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

**Review record.** One executor per plan in its own worktree, on Devin (a fusion of Claude Fable 5.2 and SWE-2.1). The advisor read every source hunk and re-ran lint, typecheck, the build and the full suite on every branch before it was pushed. An independent reviewer with no history of the work (the same fusion, through Devin) reviewed 186, 188 and 193, the three with the widest behaviour change. The other seven were read by the advisor only: a constant, two validators, one function, one limiter, one new export, one docs pull request and two small Loki branches. CodeRabbit left no finding on the first two pull requests and then ran out of free reviews.

- **188.** Approved in one round. The reviewer probed it end to end through the plugin: a `service` key a handler logs lands under `context` and does not rename the service, a service name with a colon gets its own stream, and a non-string `meta.service` is ignored. Two nits left: the formatter re-flowed a table in `datadog.mdx`, and the helper exists in both adapter files.
- **186.** Approved in one round. Two nits declined: an empty-string `labels.service_name` now wins over the environment, as an empty `serviceName` option already did; `environment: ''` blocking the `SENTRY_ENVIRONMENT` fallback is what `main` did.
- **193.** The reviewer compared base and head with probes: the plugin mounted directly in `group()` and in `guard()`, head and tail sampling (buffered lines are now rescued), two sibling instances, AsyncLocalStorage, 500 concurrent failing requests, and `aot: false`, which is identical to base. It found one regression. On a compiled app, when an error hook registered after the plugin awaits real I/O before answering with another status, the fallback writes the line first, so the line says 500 where the client gets the hook's status and where `main` logged that status. Nothing tells the fallback that the remaining error hooks have finished, so no fixed delay is sound. The limit was accepted against the alternative, no line at all for every thrown error in that layout; two tests pin it and the changeset states it. A second fix round changed how the test file declares its validated route, which Elysia 2 refused to build; the suite then passed on Elysia 2.0.0-beta.32 without any assertion branching on the major.
- **189.** `normalizeLoggedError` returns `{ error: { ... }, message }`, one level deeper than the plan assumed, so the innermost cause in the test sits at depth 5. The default of 8 covers it.
- **191.** The `redactKeys` errors are `TypeError`s, which the linter's fix chose; the messages are the plan's.
- **194.** Where an example had no `customLogFormat` (the usage page, the README, the skill), `ip: true` was removed instead of a format being added.
- **195.** The enricher reads `process.env` directly; importing the adapters' helper would have pulled adapter code into the enrichers entry. Its docs snippet carries an import line because the snippet checker's list of auto-imported names is in a script the plan left out of scope.

**After the merges.** `main` at `36534f9f`, with both sets and the bot pull requests merged: lint, typecheck and build exit 0, 1692 tests pass in 118 files. The docs bot opened three pull requests from these merges; each was checked against the code and merged: [#732](https://github.com/PunGrumpy/logixlysia/pull/732) (the startup checks of plan 191), [#734](https://github.com/PunGrumpy/logixlysia/pull/734) (`deploymentEnricher` in two lists) and [#740](https://github.com/PunGrumpy/logixlysia/pull/740) (the limit of plan 193 on the log levels page).

**Merge notes.** Every pull request merged with every check green on its final head. #733 was rebased onto `main` and force-pushed once after its Vercel deployment failed while the same commit built locally; the second deployment passed. A branch was allowed to merge while behind `main` when the commits it lacked touched none of its files. No human reviewed any of them before they merged; the maintainer authorised that for this run, with the admin bypass. `/tmp` is a 2.9 GB tmpfs on this machine and filled once with two worktrees in it; worktrees belong under the home directory.

### Deferred findings (vetted, not planned this round)

- **A streamed handler on the hook path is logged before its body runs** (`src/index.ts`, `onAfterHandle` finishes an unwrapped request before `wrapStream`). With `aot: false`, inside `group()` or `guard()`, or on a second instance's routes, a generator that fails after its first chunk is logged as a clean 200, context merged in the body is missing, and lines logged in the body are head-dropped with no tail rescue. Probed. M; the same hook path as plan 193.
- **`mount()` with `aot: false` is logged as INFO 200 and loses the request-id header** (`src/index.ts`, `onAfterResponse` falls back to `set.status`). Probed: a mounted handler answering 503 gives the client 503 and the line 200. The hooks cannot see the mounted response. M, investigate.
- **With two plugin instances on a compiled app, a throw in the second instance's routes is logged by the first without its message**, and the second instance's buffered lines are never written. Probed before plan 193; not re-probed after it. M.
- **A later `afterHandle` or `mapResponse` status is not the one logged inside `group()` on a compiled app either.** New evidence on the fifteenth pass's deferred item, which named `aot: false` only.
- **A 413 loses a whole backlog batch** (`src/adapters/shared.ts`, a request takes up to 500 entries, never sized, and 413 is not retried). Probed with the Datadog adapter: 500 records of 12 KB each, one 6.2 MB request, `send-failed: 500`. Batches only reach 500 when the backend is slow, which is when it happens. Split the batch on 413, or cap a request by bytes. M; touches the queue's accounting.
- **A record sent through `withRedaction` is stamped when the model finishes, not when it was logged** (`src/adapters/shared.ts` stamps in `log()`, `src/desertant.ts` calls it after redaction). Probed: ten records logged together with a 100 ms model were stamped 100 ms to 1 s late. Needs a channel for the time through `Transport.log`. M, public interface.
- **Credentials in query strings outside the request URL are not masked, and signed-URL query names are not sensitive** (`src/utils/redact.ts`). A URL inside a message or error text keeps `?token=`; in the request URL `X-Amz-Signature`, `sig`, `signature` and `sessionid` keep their values. Narrower than the key widening the twelfth pass rejected: query names and free text only. M; false positives are the risk.
- **The release workflow publishes only when the head commit message starts with `Version Packages`** (`.github/workflows/release.yml`). Pull request #600 was merged as a merge commit, the run ended green with the publish step skipped, and 6.13.0 was never published although `CHANGELOG.md` has it. Decide on "the version in `package.json` is not on npm" instead. The same job installs and runs every workspace's dependencies while it holds the publish identity. Workflow files need the maintainer's token. S to M.
- **`bun.lock` records the package at 6.13.0** while `package.json` says 6.15.0; the version script never refreshes the lockfile, so unrelated pull requests pick up the hunk. S, in the same workflow.
- **A recording that finishes after its pull request merges leaves a pre-release and tag behind** (`terminal-recording.yml`, `terminal-recording-cleanup.yml`), and **`docs-redeploy.yml` has run once ever, for a recording pre-release**. S each, workflow files.
- **`features/formatting.mdx` still describes `{query}` as only the raw query string and does not say `{ip}` needs `ip: true`.** Left out of plan 194's scope. S.
- **The docs snippet checker reads only `apps/docs/content`**, so the skill file and the README are not compiled in CI, and its list of auto-imported names lacks `deploymentEnricher`. S.
- **Options still unchecked at startup**: `onError`, `logFilePath`, `useAsyncLocalStorage`, `autoRedact`. None loses data silently.
- **The access line copies the request context and then deep-merges it with itself** (`src/index.ts` `emitAccessLine`, `src/logger/emit.ts`). Read only, not measured. S.
- **Left by this pass's work**: on the hook path the line of an error hook that answers after awaiting carries the earlier status (plan 193); the `recordService` helper is the same five lines in `src/loki.ts` and `src/datadog.ts` (plan 188); `withRedaction` has no cap on strings per record, and after one model call fails the record's queued calls still run (plan 190).

### Direction (options for the maintainer, not built)

- **The OTLP and HyperDX half of plan 188.** Their service is a resource attribute of the whole batch, so using the record's `service` means splitting a batch by service. M.
- **Trace ids where Datadog and Sentry read them**: a root `dd` block with the trace and span ids on Datadog events, `span_id` on Sentry log items. The OTLP adapter already promotes them. Datadog's exact contract for a 128-bit trace id was not checked against its documentation. S.
- **PostHog `$session_id` from a context field**, so a log opens from a session replay. An opt-in flag for anonymous events is a second step that changes person counts. S.
- **Sentry issues for 5xx errors**, opt-in: an `ERROR` record with a serialized error also emits an event item. One extra request per error; needs a cap. M.
- **`OTEL_EXPORTER_OTLP_COMPRESSION=gzip`**, which the OTLP adapter ignores although it reads the endpoint, header and resource variables. `node:zlib` does not load in a CommonJS bundle (plan 149), so it needs a fallback. M.
- **ClickHouse asynchronous inserts**, opt-in, since a failed insert is then no longer reported to the client. S.
- **Behaviour instead of docs for plan 194**: put the client IP on the record when `ip: true`, and make `{pathname}` skip the query when the format has `{query}`. Both change output; the first sends personal data to transports.

### Findings considered and rejected

- **`withRedaction` passing values through at its depth limit**: documented behaviour. The defect was the default being shallower than the plugin's own record, which plan 189 fixed.
- **A fixed, longer delay for plan 193's fallback**: any delay loses to a slower error hook, and a long one writes the line late and out of order.
- **Loki `labelFields` from records**: invites high-cardinality labels; plan 080 already deferred Loki labels.
- **`OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf`**: needs an encoder of its own, too large for one pull request.
- **A stack trace through `__tests__/plugin/final-line.test.ts:486` in the suite's output**: present on `main`; it comes from a test that throws on purpose.

### Not audited this run

`apps/docs` outside its MDX content, `packages/video`, the docs pages `adapters/axiom.mdx`, `clickhouse.mdx`, `hyperdx.mdx`, `posthog.mdx`, `overview.mdx`, `integrations/*` and `features/*` other than websocket, a live WebSocket connection, `src/logger/pino-key-mask.ts`, file rotation and retention beyond reading, Node 22, `bun audit`, and any real vendor backend or vendor documentation.

## December 2026 sixteenth pass, first set (181–185): the OTLP service name, credentials in endpoint URLs, startup checks, `waitUntil`, four sentences

Generated by the improve skill on 2026-12-04 from a read-only audit of this repository at commit `f5d2b041`. The maintainer's request was started twice, in two sessions on the same checkout; the other session's set, 186–195, is recorded above. Four read-only auditors each took one slice: the plugin core; the adapters, output and redaction; tests, CI, the published artifact and the docs; and direction against the sibling logging library the maintainer named as the reference (named only on the comparison and migration pages, by request). The advisor re-read every cited range, ran its own probes where reading did not settle a claim, and selected five plans. The run was not interactive. Each plan was executed on its own branch with atomic commits and no attribution, reviewed, and squash-merged with the admin bypass, and every delegate ran on the Devin provider. Baseline at `f5d2b041`: lint, typecheck and build exit 0, 1618 tests pass in 116 files.

One issue was open: [#711](https://github.com/PunGrumpy/logixlysia/issues/711), an explicit `serviceName` losing to `service.name` in `resourceAttributes`. Plan 181 fixed it for the OTLP adapter and for HyperDX, which shares the code, and #735 closed it.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [181](181-explicit-service-name-wins-over-resource-attributes.md) | An explicit `serviceName` names the service on the OTLP and HyperDX resource | P1 | S | — | DONE — [PR #735](https://github.com/PunGrumpy/logixlysia/pull/735) — squash-merged as `53174e05`; one review round |
| [182](182-endpoint-credentials-become-basic-auth.md) | Credentials in an adapter endpoint URL are sent as Basic auth and never reach the request URL | P1 | S | — | DONE — [PR #736](https://github.com/PunGrumpy/logixlysia/pull/736) — squash-merged as `822870bf`; one review round |
| [183](183-enrichers-and-request-id-generator-checked-at-startup.md) | A malformed `enrichers` list or `requestId.generator` is rejected when the plugin is created | P3 | S | — | DONE — [PR #737](https://github.com/PunGrumpy/logixlysia/pull/737) — squash-merged as `1778e1ca`; one review round, rebased once |
| [184](184-skill-transports-and-migration-sentences.md) | The shipped skill, the transports page and the migration page say what the code does | P3 | S | — | DONE — [PR #738](https://github.com/PunGrumpy/logixlysia/pull/738) — squash-merged as `213c9983` |
| [185](185-wait-until-flushes-after-each-request.md) | A `waitUntil` option keeps a serverless function alive until each request's logs are delivered | P2 | M | — | DONE — [PR #739](https://github.com/PunGrumpy/logixlysia/pull/739) — squash-merged as `2c723bd4`; one review round, rebased twice |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

**Probes behind the plans.** 182: under Node 26, `createLokiTransport({ url: 'http://alice:<password>@127.0.0.1:9', retries: 0 })` from `dist/` rejected `flush()` with `TypeError: Request cannot be constructed from a URL that includes credentials: http://alice:<password>@...`, the password in the message; under Bun the same URL reached a local server as `authorization: Basic ...`. Rejecting such a URL, as Axiom's `edgeUrl` does, would break the Bun users it works for today, so the plan moves the credentials into the header on every runtime. 184: a level with no head rate is kept at 100 percent (`src/sampling/index.ts`, `rates[level] ?? FULL_RATE`).

**Review record.** One executor ran the five plans, each in its own worktree, on Devin (a fusion of Claude Opus 5.5 and GPT-6.1 Terra). The advisor read every hunk. An independent reviewer with no history of the work (Devin, same fusion) read all five diffs and probed each the way an application would: all 48 combinations of the OTLP and HyperDX name sources; the built adapters under Node and Bun with credentialed URLs, encoded, user-only, password-only and an existing `Authorization` header in four casings; the startup checks through `logixlysia()` with class-instance enrichers and presets; and `waitUntil` with streamed responses, a 500, an app `onError`, two instances and `runJob`. Verdicts: 184 PASS, the other four PASS with notes. Taken, each with a test that failed first where it was code:

- **185.** A per-request flush that ran past `flushTimeoutMs` reported "shutdown flush did not complete" through `onError`, and without `onError` wrote one unthrottled stderr line per request during a backend outage. The hand-off now flushes under a deadline that reports nothing; the adapters already report their own send failures. The page also says that `flushTimeoutMs: 0` gives `waitUntil` nothing to wait for. The plan's first test expected nothing sent before the handed promise was awaited, but the flush starts at once; the test transport now holds delivery behind a gate.
- **182.** The header scan ran for every URL, so a JavaScript caller of `createHttpTransport` that left out `headers` got a `TypeError` at construction where `main` worked. Headers are now read only when the URL carried credentials.
- **181.** The OTLP options row for `resourceAttributes` now says when its `service.name` counts.
- **183, 185.** A `null` value is named `null` in the error, through the `describeType` helper the other set added.
- Declined: two plugin instances, where a later instance's `useLogger()` line goes to the first instance's transport, which is not handed to `waitUntil` (two instances are discouraged and `app.stop()` has the same limit); an empty-string `serviceName`, as on `main`; four shapes that untyped code could pass and that now throw (`enrichers: null`, `{ request: null }`, `{ response: false }`, `generator: null`), all rejected by the types.

**Merge notes.** The other session merged ten pull requests while this set was in review, so #735 and #736 merged behind `main`; `main` with both was then checked (1685 tests pass) and the one interaction probed: with credentials in the Loki URL, `LOKI_PASSWORD` alone still sends its bearer token, `LOKI_USERNAME` and `LOKI_PASSWORD` their Basic pair, and a full push URL keeps its path, each without the credentials in the URL. #737 conflicted in `src/config/resolve-options.ts` with the other set's startup checks; it was rebased onto `main` and checked again, keeping both sets of checks and one type helper. #739 was rebased twice and checked again each time. Every pull request merged with every check green on its final head. No human reviewed any of them before they merged; the maintainer authorised that for this run, with the admin bypass. The docs bot opened [#744](https://github.com/PunGrumpy/logixlysia/pull/744) from #739 (`waitUntil` in the `Options` type and the transports page); it was checked against the code and merged. After the merges, `main` at `2c723bd4`: lint, typecheck and build exit 0, 1714 tests pass in 121 files.

### Deferred findings (vetted, not planned this round)

- **Mixed `useAsyncLocalStorage` across two plugin instances** (`src/index.ts`, `wrapFetch`; `src/context/storage.ts`, `recordStorageMode`). When the first registered instance has it off and a later one on, Elysia keeps only the first instance's `wrap` and `onRequest`, so `useLogger()` may return the no-op logger, and the later instance's `recordStorageMode(true)` suppresses the fallback warning. Not probed end to end. M.
- **A later `onError` replaces an error already recorded for the request** (`src/index.ts`, `record.error = error` where other paths use `??=`). Needs a probe of the order in which Elysia runs a failing stream and a hook that throws. S.
- **`sanitizeLogText` keeps U+2028, U+2029, bidi and zero-width characters** in the text console and file lines (`src/utils/sanitize.ts`). JSON output is unaffected and common line readers do not split on U+2028; the risk is a spoofed terminal display. S.
- **Left by this set's reviews**: URL credentials are dropped without a word when the adapter already sends an `Authorization` header (the overview page states the precedence); with two plugin instances a later instance's `useLogger()` line is not covered by `waitUntil`.

### Direction (options for the maintainer, not built)

- **Audit records on the request logger**: a `log.audit({ action, actor, target, outcome })` that merges an `audit` object into the request context and keeps the request past head sampling, as an error does. The reference library ships this with a deny form and a diff helper. M.
- **Error definitions**: a `defineErrorCatalog(prefix, map)` returning `HttpError` factories, so throw sites stop restating `code`, `why`, `fix` and `link`. The reference library added a cross-copy registry for these in its latest minor. S to M.
- Plan 185 was the third suggestion of the direction auditor, taken as a plan: the serverless gap was listed in this site's own docs and the change reuses the existing flush.

### Findings considered and rejected

- **The set of in-flight transport promises is shared by every plugin instance** (`src/output/index.ts`): only the first instance's `onStop` runs when several are mounted, so the shared set is what lets that stop wait for every instance's deliveries. Splitting it per instance would drop the others' work at shutdown.
- **The text file line writes `context` without a length cap** (`src/output/file.ts`): explicit (`Number.POSITIVE_INFINITY`), and the console line does the same. The context is what the app chose to log; cutting it loses data.
- **A thrown value whose `status` getter throws escapes `handleHttpError`**: needs a hand-built hostile object; no ordinary application throws one.
- **`parseRequestUrlOnce` parses the URL up to four times per request**: about a microsecond each, below the bar; the redacted request is a different object, so a cache keyed by request would miss on half the calls.
- **The Elysia 2 CI job installs `exact-mirror@^1.2.7` outside the lockfile** (`.github/workflows/validate.yml`): that job already resolves Elysia from a moving tag; one more floating peer of Elysia changes nothing about what it proves.

### Not audited this run

`apps/docs` outside its MDX content, `packages/bench`, `packages/video`, `apps/elysia`, the release, preview and recording workflows, any real vendor backend, and the library on Elysia 2 release candidates beyond what CI runs. The core and adapter auditors had no shell, so their runtime claims were probed by the advisor or deferred.

## November 2026 fifteenth pass (169–180): jobs and tail sampling, startup validation, the file sink, OTLP, redaction of relative URLs, the redaction wrapper, the comparison pages

Generated by the improve skill on 2026-11-29 from a read-only audit of this repository at commit `d979bc3f` (`origin/main` after the fourteenth pass and the 6.15.0 release). Four read-only auditors each took one slice: the plugin core; the adapters, output and redaction; tests, CI, the published artifact and the docs pages earlier passes had not checked; and direction against the sibling logging library the maintainer named as the example (it is named only on the two comparison pages, by request). The advisor re-read every cited range, re-ran the auditors' probes, and selected twelve plans by leverage. The run was not interactive. The maintainer asked for each plan to be executed on its own branch with atomic commits and no attribution, reviewed, and squash-merged, with the admin bypass allowed, and for every delegate to run on the Devin provider. Baseline at `d979bc3f`: lint, typecheck and build exit 0, 1571 tests pass in 112 files. After the twelve merges, `main` at `30e8db93`: lint, typecheck and build exit 0, 1618 tests pass in 116 files.

No issue was open when the pass started or when it ended. The three pull requests of the docs bot that were open at the start were checked against the code and merged: [#686](https://github.com/PunGrumpy/logixlysia/pull/686) (a later plugin instance has its request id, enrichers and sampling), [#673](https://github.com/PunGrumpy/logixlysia/pull/673) (`withRedaction` under a deadline) and [#668](https://github.com/PunGrumpy/logixlysia/pull/668) (an app bundled to CommonJS).

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [169](169-run-job-failure-reaches-the-tail-verdict.md) | A job that throws hands its error to tail sampling | P1 | S | — | DONE — [PR #697](https://github.com/PunGrumpy/logixlysia/pull/697) — squash-merged as `3bf2e7cb` |
| [170](170-malformed-transports-fail-at-startup.md) | A `transports` value that cannot log is rejected when the plugin is created | P2 | S | — | DONE — [PR #693](https://github.com/PunGrumpy/logixlysia/pull/693) — squash-merged as `8881d1c7`; one fix round |
| [171](171-preset-config-is-not-shared.md) | Resolving a preset returns a config no other caller shares | P2 | S | — | DONE — [PR #694](https://github.com/PunGrumpy/logixlysia/pull/694) — squash-merged as `4c5eb8d3` |
| [172](172-file-sink-writes-the-whole-batch.md) | The file sink writes every byte of a batch or reports the write as failed | P1 | S | — | DONE — [PR #698](https://github.com/PunGrumpy/logixlysia/pull/698) — squash-merged as `e9eed885` |
| [173](173-otlp-headers-one-value-per-name.md) | The OTLP adapter sends one value per header whatever the spelling of its name | P2 | S | — | DONE — [PR #699](https://github.com/PunGrumpy/logixlysia/pull/699) — squash-merged as `4cd2a128` |
| [174](174-otlp-resource-attributes-from-the-environment.md) | The OTLP adapter puts `OTEL_RESOURCE_ATTRIBUTES` on its resource | P3 | S | 173 | DONE — [PR #708](https://github.com/PunGrumpy/logixlysia/pull/708) — squash-merged as `a66feb5b`; one fix round |
| [175](175-relative-url-headers-mask-query-keys.md) | A relative URL in a `Location`, `Content-Location` or `Referer` header has its sensitive query values masked | P2 | S | — | DONE — [PR #705](https://github.com/PunGrumpy/logixlysia/pull/705) — squash-merged as `25cf326c`; three review rounds |
| [176](176-with-redaction-flushes-the-wrapped-transport.md) | `withRedaction` flushes the transport it wraps instead of waiting for it, and gives up on a queue once | P2 | S | — | DONE — [PR #706](https://github.com/PunGrumpy/logixlysia/pull/706) — squash-merged as `57fc4e8c`; two review rounds; narrowed to `flush()` |
| [177](177-tail-keep-sees-the-request-method.md) | A `sampling.tail.keep` predicate receives the request method | P3 | S | — | DONE — [PR #703](https://github.com/PunGrumpy/logixlysia/pull/703) — squash-merged as `4b6b7f56`; one fix round |
| [178](178-comparison-and-migration-pages-are-accurate.md) | The comparison and migration pages describe both libraries as they are | P2 | S | — | DONE — [PR #700](https://github.com/PunGrumpy/logixlysia/pull/700) — squash-merged as `c689d4e6`; one fix round |
| [179](179-jobs-and-contributing-pages-say-what-happens.md) | The background jobs page and the contributing page say what the code and the tests do | P3 | S | — | DONE — [PR #701](https://github.com/PunGrumpy/logixlysia/pull/701) — squash-merged as `c03faec8` |
| [180](180-every-entry-loads-under-node.md) | A test loads every published entry under Node | P3 | S | — | DONE — [PR #704](https://github.com/PunGrumpy/logixlysia/pull/704) — squash-merged as `83077862` |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

**Review record.** One executor per plan in its own worktree, on Devin (a fusion of GPT-6.2 Astra and SWE-2.1; SWE-2.1 alone for 179 and 180). The advisor read every source hunk and re-ran lint, typecheck, the build and the full suite on every branch before it was pushed. An independent reviewer with no history of the work (GPT-6.2 Sol, through Devin) reviewed ten of the twelve; 179 and 180, two paragraphs of docs and one test file, were read by the advisor only. A finding was taken when an ordinary application could hit it or a shipped sentence was wrong, and declined with a reason otherwise. A small finding was fixed by the advisor with a test that failed first; a larger one went to a fresh executor.

- **170.** The first version accepted only objects, so a function carrying a `log` method, which the dispatcher delivers through, was rejected. The merged check asks only for a callable `log`.
- **175.** Three rounds. The first version scanned each query value on its own and lost matches that span a key and its value, which `main` masked. The second scanned the whole value first, which could mask a key before it was classified and leave its value visible. The merged order is: classify each key from the header as written, replace the value of a sensitive key, then run the whole-value scan. Declined: a sensitive key written with an invalid percent-escape, and a pattern match that spans two query pairs. The second is protection `main` had and the merged code does not: in `/cb?next=https://user:secret&token=x@host` the old whole-value scan masked `secret`, and replacing the `token` value first removes the `@` the pattern needed.
- **176.** The plan asked `close()` to flush the wrapped transport first. Two existing tests pin `close()` from both sides (it must not close before deliveries settle, and must not call the wrapped `flush`), so the plan was narrowed to `flush()`. The reviewer then showed that `flush()` returned while a record was still inside an asynchronous `log()` of the wrapped transport, which `main` sent; the merged `flush()` flushes once more after the deliveries that were pending settle. A record waiting for the model to load when a close gave up is no longer sent to the model. Declined: the second flush can be called with a signal that has already aborted, and is awaited; a transport that ignores the signal keeps a direct caller waiting, as its first flush already could.
- **177.** The runtime change was approved. Three wording findings were taken: the example names the buffer cap, the doc comment does not promise an upper-case method, and the skill file lists `error` and the depth of the copy. The plan pointed at a sentence in the API reference that is in the skill file; the executor stopped before any edit and the plan was corrected.
- **178.** The reviewer checked every changed sentence against a clone of the other library. The redaction row had said its Elysia plugin needs `redact: true`; a request with no drain is printed without redaction either way, so the row says only that registering the plugin does not turn it on. Also taken: the setup example names the two variables its adapter needs, the custom transport awaits its writer, the AI note says when usage lands on the access line, and the sampling paragraph names the fields a keep predicate receives. Declined: binding `app` and `sendToService` in snippets, which are ambient names by this site's convention.
- **174.** Review found that a percent-encoded key such as `service%2Ename` was left encoded; keys are now decoded, with a test that failed first. The reviewer's probe of every combination of the four name sources ran before that fix and was not repeated after it, and the fix was not sent to a reviewer again. Declined: discarding the whole variable when one pair is malformed, and a `__proto__` key, which the parser drops.
- **169, 171, 172, 173.** Approved in one round. For 169 the reviewer's nit was taken: the second test now proves the line was buffered. For 172 two test nits were declined.

**Executor setup.** The first two executor rounds stopped at setup and changed nothing. Git over SSH does not work from an agent's shell here (the signing agent does not answer), so executors no longer fetch: the advisor fetches over HTTPS and names a base commit that is already in the local object store. T3 names each worktree's branch itself, so an executor keeps that branch and resets it to the base, and the final branch name is given when pushing. Commits are unsigned for the same reason; squash merges land signed by GitHub.

**Merge notes.** On each final head every check passed except `code/snyk`, which reports an account quota. CodeRabbit ran out of free reviews after the first pull requests and left no finding on any. A branch was allowed to merge while behind `main` only when the commits it lacked touched none of its files; 171 shares a file with 170 and was rebased and checked again. No human reviewed any of them before they merged; the maintainer authorised that for this run, with the admin bypass. The docs bot opened three more pull requests from these merges. #696 and #707 were checked and merged; #707 changes a file #696 had just changed, so instead of the rebase the gate asks for, the merge of its head into `main` was linted and typechecked locally, since the bot's branch is not ours to push. #702 could not merge after #703 rewrote the same paragraph, so its two sentences went in as #709 and #702 was left open for the maintainer. The claim of #668 that an app bundled to CommonJS writes its log file was probed after the merge with a Bun-built and an esbuild-built bundle under Node: both wrote the line. The squash commits of the five bot pull requests carry the bot's `Co-authored-by` trailer, which GitHub adds. The "Version Packages" pull request (#695) was left for the maintainer: merging it publishes to npm.

**Agent rule files.** Two tools write or ship instructions for agents into this checkout: `node_modules/elysia/CLAUDE.md` asks an AI to add a sentence to pull requests and source files, and `turbo` appends a guidance block to `AGENTS.md` on every repository-scoped command it detects an agent running. Neither was followed or committed. Setting `"agentGuidance": false` in `turbo.json` stops the second.

### Deferred findings (vetted, not planned this round)

- **With `aot: false`, a status set by a later `afterHandle` hook is not the one logged** (`src/index.ts`, the plugin finishes in its own `onAfterHandle`). Probed: a route-local `afterHandle` that sets 418 gives the client 418 and the access line 200; with `aot: true` both say 418. The request id must be echoed before the response is built and the status is final only after it, so the fix is a design change in the hook path, which took three fix rounds in plan 164. M, needs a spike.
- **Dispatching the same `Request` object twice through `app.handle` logs only the first** (`src/index.ts`, records are keyed by the request object). Probed on both paths. Timing, line ownership and the scoped logger are keyed the same way, so reopening the record alone is not enough. M; rare outside test harnesses.
- **A stream that fails after its `finish` chunk is counted as a finished AI call** (`src/ai.ts`, `settle`). Probed. The usage is known by then and the comment above `cancel` treats that state as completed on purpose; counting it as an error is the maintainer's call. S.
- **A base URL with a query string gets the vendor route appended inside the query** (`src/otlp.ts`, `src/hyperdx.ts`, `src/loki.ts`, `src/axiom.ts`). Probed for OTLP. A base endpoint with a query is unusual; append to the URL's pathname when one is reported. S.
- **The OTLP adapters retry every 5xx and 408**, where the OTLP/HTTP specification names 429, 502, 503 and 504 as the retryable statuses (`src/adapters/shared.ts`, shared by all adapters). Probed: three requests for a 500. Needs a per-adapter predicate in the retry helper. S.
- **A backend's response text is copied into the error an adapter reports** (`src/adapters/shared.ts`, a 200-character preview through `sanitizeLogText`). A backend that echoes a rejected record could put its content in stderr or an error monitor. The preview is the diagnostic plan 079 bounded on purpose; an option to omit it is the maintainer's call. S to M.
- **Two loaded copies of the package do not share the request scope** (`src/context/storage.ts`, one `AsyncLocalStorage` per module evaluation). Probed with a second physical copy of the build: a helper using the second copy's `useLogger()` lost its fields. A versioned process-global holder would fix it. M.
- **`traceparentEnricher` writes the caller's span id as `span_id`**, which the OTLP adapter promotes to the record's own span (`src/enrichers.ts`, `src/adapters/otlp-core.ts`). An opt-in parent-only mapping is an API addition; the maintainer's call. S.
- **The suite does not typecheck against Elysia 2**, which the peer range includes (`.github/workflows/validate.yml`, the Elysia matrix builds and tests only). Carried from earlier passes. M.
- **Left by this pass's reviews**, each rare: in a relative URL header a pattern match that spans two query pairs can be broken when the second pair's value is replaced, and a sensitive key written with an invalid percent-escape is not recognised (`src/utils/redact.ts`, `redactRelativeUrl`); `withRedaction`'s second wrapped `flush()` can be called with a signal that has already aborted, and its `close()` still waits for a batching transport's deliveries before closing (`src/desertant.ts`); a malformed `OTEL_RESOURCE_ATTRIBUTES` is read pair by pair where the OpenTelemetry resource specification recommends discarding it whole (`src/otlp.ts`); the file sink's short-write tests patch the `FileHandle` prototype for the length of one test.
- Carried from the fourteenth pass and still open: `status(401, new FormData())` from a `resolve` with `aot: false`; the API snapshot not listing type exports. Carried from the twelfth: `sanitizeLogText` cutting a surrogate pair; a URL re-serialized when nothing was masked; `src/desertant.ts` copying an Error's own `__proto__` key.

### Direction (options for the maintainer, not built)

- **Share the request scope across copies of the package**, as above. The smallest slice keeps `useLogger().mergeContext(...)` as the call site and moves only the storage holder behind a versioned global symbol.
- **`captureUnhandled`, `store.pino` through the transports, and a receiver for `logixlysia/http`** stay as written in the twelfth pass. Nothing new was learned about them.

### Findings considered and rejected

- **A throwing getter in logged data makes an adapter's `log()` throw**: true for a direct call, but the plugin calls every transport inside a `try` and reports the failure through `onError` (`src/output/index.ts`), so a request cannot fail from it.
- **A Node job in CI that imports every entry**: the suite already runs under a `node` binary in one test; plan 180 adds the import of every entry as a test, with no workflow change.
- **An installed dependency ships an agent rule file** (`node_modules/elysia/CLAUDE.md`) that asks an AI to add a sentence to pull requests and source files. It is a file of that project inside its npm package, not a rule of this repository, and nothing in this pass followed it. It is a fact about agent tooling, not a defect of the package.
- **Line numbers of `.github/workflows/validate.yml` cited by one auditor did not exist** (the file has 184 lines); the claim behind them was checked against the real file.

### Not audited this run

`apps/docs` outside its MDX content, `packages/bench`, `packages/video`, `apps/elysia`, the release, preview and recording workflows, the third column of the comparison table, the library on Elysia 2 release candidates beyond what CI runs, and any real vendor backend.

## November 2026 fourteenth pass (164–168): the hook path with `aot: false`, endpoint masking, quiet jobs, the comparison page, a workflow token

Generated by the improve skill on 2026-11-27 from a read-only audit of this repository at commit `6a516de2`. Four read-only auditors covered the plugin core, the adapters and output, tests with CI, docs and dependencies, and direction. The advisor re-read every cited range and ran a probe where reading did not settle it. The maintainer asked for each plan to be executed on its own branch with atomic commits and no attribution, reviewed, and squash-merged, with the admin bypass allowed. No issue was open when the pass started or when it ended. Baseline at `6a516de2`: lint, typecheck and build exit 0, 1556 tests pass.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [164](164-hook-path-short-circuit-line.md) | With `aot: false`, a request a hook answered is logged with the status the client got and no invented error | P1 | S | — | DONE — [PR #691](https://github.com/PunGrumpy/logixlysia/pull/691) — squash-merged as `982ee30d`; three fix rounds |
| [165](165-endpoint-error-masks-userinfo-without-a-scheme.md) | An invalid adapter endpoint with credentials and no scheme is reported without them | P2 | S | — | DONE — [PR #689](https://github.com/PunGrumpy/logixlysia/pull/689) — squash-merged as `81336fb3`; one fix round |
| [166](166-run-job-success-line-opt-out.md) | `runJob` can skip the final line of a job that succeeds | P2 | S | — | DONE — [PR #690](https://github.com/PunGrumpy/logixlysia/pull/690) — squash-merged as `66b0340c` |
| [167](167-comparison-page-current.md) | The comparison page states the other library's redaction and framework coverage as they are today | P3 | S | — | DONE — [PR #688](https://github.com/PunGrumpy/logixlysia/pull/688) — squash-merged as `8afbc0f6` |
| [168](168-docs-redeploy-token-has-no-permissions.md) | The docs redeploy workflow runs with a token that can do nothing | P3 | S | — | DONE — [PR #687](https://github.com/PunGrumpy/logixlysia/pull/687) — squash-merged as `1e2bc254` |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

**Review record.** One executor per plan in its own worktree. The advisor read every diff. The independent reviewer of earlier passes (GPT-6.2 Sol) was unreachable: its provider answered 404 on every call. Gemini 4 Neon reviewed 164, 165 and 166 instead, and GPT-6.2 Astra also reviewed the first round of 164. 167 and 168 were read by the advisor only.

- **164.** The first implementation had three faults. Its new `resolve` cases called `.resolve()`, which Elysia 2 does not have. It took the status of a `Response` over `set.status`, so a later plugin instance logged 409 for a request the client saw as 418 after a `mapResponse`. It dropped every function on `context.error`, so a function that was really thrown became an empty INFO line. The second round found that after an error `responseValue` can still hold a `Response` the client never got; the merged hook reads a `Response` only when nothing was thrown and `set.status` is the default. The test for that asserted a client status of 200, which Elysia 2 answers with 409, and failed both Elysia 2 jobs; it now compares the logged status with the one the client got. The last source commit was not sent to a reviewer again.
- **164, declined.** With `aot: false`, a `resolve` returning `status(401, new FormData())` sends 200 on Elysia 1.4.30 and is logged as 401. `main` did the same before this pass.
- **165.** The first implementation made the scheme optional. The reviewer showed that the rule stopped at a line break, so a password containing one was masked only in part. The merged rule also matches across line terminators.
- **166.** Approved. Two points declined: no test proves that `closeRequest` and `sampling.finalize` still run when the success line is skipped, and an untyped caller passing a third argument that is not an object gets the default. The API snapshot did not change although `RunJobOptions` is a new export; the type is in `dist/index.d.ts`, and why the snapshot does not list it was not looked into.
- **167.** The plan said `autoRedact` masks by key name only. The configuration page says it also masks by value, and the executor wrote the cell from that page. The advisor then corrected "off by default" to say the `prod` preset turns it on.

**Merge notes.** On each final head every check passed except `code/snyk`, which reports an account quota. CodeRabbit had no reviews left for #691 and left no comments on the others. No human reviewed any of them before they merged; the maintainer authorised that for this run, with the admin bypass.

### Deferred findings (vetted, not planned this round)

- **No test that `runJob` with `successLine: false` still closes the request scope and finalizes sampling** (`__tests__/plugin/run-job.test.ts`). A tail-sampling case where the job logs through `useLogger()` would cover it. S.
- **`status(401, new FormData())` from a `resolve` with `aot: false` is logged as 401 while the client gets 200** on Elysia 1.4.30. Reported by a reviewer, not reproduced by the advisor. S.
- **The API snapshot does not list type exports such as `RunJobOptions`.** Not investigated.

## November 2026 thirteenth pass (161–163): a blocked Loki push, enricher isolation, the coverage task

Planned at `ab502d19` on 2026-11-27. This section was written during the fourteenth pass from the plan files and the merged pull requests; the pass left no audit notes or review record here.

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [161](161-loki-blocked-push.md) | Report a blocked Loki push instead of acknowledging the batch | P1 | S | — | DONE — [PR #685](https://github.com/PunGrumpy/logixlysia/pull/685) — squash-merged as `1f531a10` |
| [162](162-enricher-merge-isolation.md) | Isolate errors while applying an enricher's fields | P1 | S | — | DONE — [PR #684](https://github.com/PunGrumpy/logixlysia/pull/684) — squash-merged as `fd4f7a54` |
| [163](163-coverage-build-and-cache.md) | Make the root coverage task build first and restore its report | P2 | S | — | DONE — [PR #683](https://github.com/PunGrumpy/logixlysia/pull/683) — squash-merged as `c290ece1` |

Plan 152 of the twelfth pass, listed as blocked below when that section was written, has since merged as [PR #676](https://github.com/PunGrumpy/logixlysia/pull/676) (`6a516de2`).

## November 2026 twelfth pass (152–160): a later plugin instance, the record's service, JSON log files, adapter hardening, Elysia 2 release candidates

Generated by the improve skill on 2026-11-26 from a read-only audit of this repository at commit `be8daf5`. Four read-only auditors covered the adapter queue with the flush deadline, the plugin core with redaction, the file sink, WebSocket and AI, the docs pages earlier passes had not checked, and direction against the sibling logging library the maintainer named as the example (it is named only on the two comparison pages, by request). The advisor re-read every cited range and ran a probe where reading did not settle it. The run was not interactive, so the plans are the advisor's pick by leverage. The maintainer asked for each plan to be executed on its own branch with atomic commits and no attribution, reviewed, and squash-merged, with the admin bypass allowed. No issue was open when the pass started. Baseline at `be8daf5`: lint, typecheck and build exit 0, 1517 tests pass in 110 files.

The tenth pass (run on 2026-11-21 and 2026-11-22) left no plan files and no section here. Its work is in `main` as #646 to #652, #657, #665, #666 and #669.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [152](152-second-instance-opens-its-request-scope.md) | A second plugin instance logs its routes with its request id, its enrichers' fields and its sampling | P1 | M | — | BLOCKED — [PR #676](https://github.com/PunGrumpy/logixlysia/pull/676) is open and not merged: four review rounds each found a place where the branch logged differently from `main`; waits on the maintainer (see the review record) |
| [153](153-service-on-every-record.md) | The configured `service` name is on the record every transport receives | P1 | S | — | DONE — [PR #678](https://github.com/PunGrumpy/logixlysia/pull/678) — squash-merged as `587bc5b` |
| [154](154-file-format-json.md) | `fileFormat: 'json'` writes the log file as one JSON record per line | P2 | S | 153 | DONE — [PR #679](https://github.com/PunGrumpy/logixlysia/pull/679) — squash-merged as `8406e66` |
| [155](155-endpoint-error-hides-the-query-and-flatten-keeps-proto-key.md) | An invalid adapter endpoint is reported without its query string, and a flattened record keeps a `__proto__` key | P2 | S | — | DONE — [PR #675](https://github.com/PunGrumpy/logixlysia/pull/675) — squash-merged as `a2d3d04`; one fix round |
| [156](156-glob-errors-name-the-option.md) | An invalid glob in `logFilter.accessLine` or `sampling.tail.paths` is rejected with the option's name | P3 | S | — | DONE — [PR #674](https://github.com/PunGrumpy/logixlysia/pull/674) — squash-merged as `7efde8f`; one fix round |
| [157](157-streamed-response-headers-reach-enrichers.md) | A response-phase enricher sees a streamed response's headers | P3 | S | — | REJECTED — the finding does not reproduce: Elysia writes a streamed response's `content-type`, `cache-control` and `transfer-encoding` into `set.headers`, so the enricher already sees them, on 1.4.30 and on 2.0.0-beta.32 |
| [158](158-tests-do-not-depend-on-color-variables.md) | The test suite passes whatever `FORCE_COLOR` and `NO_COLOR` the shell exports | P2 | S | — | DONE — [PR #677](https://github.com/PunGrumpy/logixlysia/pull/677) — squash-merged as `e082e24` |
| [159](159-docs-say-what-the-code-does.md) | The API reference lists `redactPatterns`, the startup page says when no message prints, the comparison page is current, the security model lists the controls the code enforces, and the WebSocket page names the Bun that Elysia 2 release candidates need | P3 | S | 154 | DONE — [PR #681](https://github.com/PunGrumpy/logixlysia/pull/681) — squash-merged as `06416db` |
| [160](160-websocket-routes-on-elysia-2-rc.md) | Find out why WebSocket routes stopped connecting on Elysia 2.0.0-rc.5 | P1 | S | — | DONE — upstream, nothing to fix in the package; the CI job was moved to a Bun that works in [PR #680](https://github.com/PunGrumpy/logixlysia/pull/680), squash-merged as `d981b15` |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

**What plan 160 found.** Since `2.0.0-rc.5` Elysia passes `set.headers` to Bun's `server.upgrade`. With no hook writing a header that is an empty object, and Bun before 1.4.4 throws on an empty headers object there, so every WebSocket route answers 500. A plain `new Elysia().use(websocket()).ws(...)` app with none of this package's code connects on `2.0.0-rc.4` and `2.0.0-beta.32` under Bun 1.3.14, fails on `2.0.0-rc.5` and `2.0.0-rc.6` under Bun 1.3.14, and connects on all four under Bun 1.4.5. The repository pins Bun 1.3.14, so "Test on Elysia rc" failed on every pull request from 2026-11-22. The `rc` entry of that job now runs on Bun 1.4.5 and passes; every other job keeps the pinned Bun. No upstream issue was found and none was opened.

**Review record.** One executor per plan in its own worktree (Claude Opus 5.5). The advisor read every source hunk of every pull request, and sent 152, 153, 154, 155 and 156 to an independent reviewer with no history of the work (GPT-6.2 Sol). 158, 159 and the CI change were read by the advisor only. The reviewer returned `REQUEST CHANGES` on the first round of every pull request it saw except 153. A finding was taken when an ordinary application could hit it or a shipped sentence was wrong, and declined with a reason otherwise.

- **155.** The first implementation masked the userinfo before it cut the query, so an `@` in the query string let the secret through (`?email=a@example.com&api_key=…`). The merged code finds the first `?` or `#` on the original string, and prints only the scheme when an `@` follows it. ClickHouse and Sentry copied the flattened record onto a plain object again and still lost a `__proto__` field; both now build their attributes with `Object.fromEntries`. The other seven adapters were checked and already kept it.
- **156.** The first implementation rejected a bad `tail.paths` glob even when head sampling was off, where `main` starts. The merged check runs only when a head rate is below 100, through the same `resolveRates` that `resolveSampling` uses.
- **154.** Taken: the `logErrorPayload` docs now say that a JSON log file carries `error.found` and `error.errors` to disk, which the text file never did. Declined: formatting the record once for the console and the file (their timestamps can differ by a millisecond, as they do for the text line).
- **153.** Plan 153's own check command matched the navigation entry of the migration page and two sentences outside its scope. The scope was widened by those two sentences, which named another library.
- **158.** A preload that deletes the variables from `process.env` is not enough: Bun's `spawnSync` without `env` hands a child the environment the process started with. The three tests that run a child now pass `env: process.env`.
- **152 did not converge.** The plan's design read an id from `set.headers`, which made a single instance adopt a value the app had put there. Round two replaced that with a map shared by instances and added a mechanism by which the instance that writes the line also finalizes a later instance's scope; that mechanism lost a later instance's line for a `resolve` that answers 401 and for a forwarded request, so round three removed it. Round three's opening of a scope at close changed what a single instance logs when an earlier `onRequest` answers, so round four removed that too. Round four keyed the shared ids by the dispatch's `set.headers` object, and the reviewer showed that a hook which replaces that object (`set.headers = { ...set.headers, 'x-app': '1' }`) makes the later instance choose a second id, so the response carries two. The advisor had set four rounds as the limit and stopped there. The branch at `8ed475d` passes the suite on Elysia 1.4.30 (1552) and on 2.0.0-beta.32. Every regression since round two came from sharing the request id between instances. The smaller change that remains worth making is the scope alone: a later instance opens it from its derive, which gives it its enrichers' fields and request-coherent sampling, and the request id of a later instance stays a documented limit.

A plan whose design has to make two plugin instances agree on state they do not share is not an S or an M. It needed a spike first.

**Merge notes.** On each final head every check passed except `code/snyk`, which reports an account quota, and, until #680 merged, "Test on Elysia rc" for the reason above. #677, #678, #674 and #675 merged while that job was red; #679, #680 and #681 merged with it green. CodeRabbit reviewed #674 with no findings and had no reviews left for the rest. No human reviewed any of them before they merged; the maintainer authorised that for this run, with the admin bypass. The description of #681 was opened with a tool's attribution line and edited within the minute; the line is in no commit and not in the current description, but the description's edit history keeps it.

### Deferred findings (vetted, not planned this round)

- **`sanitizeLogText` can cut a string between the two halves of a surrogate pair** (`src/utils/sanitize.ts`, `out.slice(0, maxLength)`). Probed: 2047 letters followed by an emoji end in a lone `\ud83d` before the ellipsis. Cosmetic. S.
- **With `autoRedact`, a request URL that is not "plain" is re-serialized even when nothing was masked** (`src/utils/redact.ts`, `redactSerializedUrl` and `redactRequestUrl`), so the logged URL can differ from the wire in host case and dot segments. Read, not probed. S.
- **`src/desertant.ts` copies an Error's remaining own keys onto its clone with `clone[key] = …`**, so an own `__proto__` key would change the clone's prototype. Read, not probed. S.
- **Standalone `createLogger` now rejects an invalid `logFilter.accessLine` glob**, an option it does not use (since #674). No report of such a config.
- **`consoleFormat` and "JSON console lines" call the JSON line "the record a transport receives"**; the line owns `timestamp`, `level` and `message`. Carried from the eleventh pass.
- **`ensureOpen` does not close the handle it opened when `handle.stat()` throws** (`src/output/file-sink.ts`). Carried from the eleventh pass and left: no trigger is known for a `stat` that fails right after a successful `open`, and the test needs a seam the sink does not have.
- **The homepage footer links the migration page as "Migrate from evlog"** (`apps/docs/components/home/footer.astro`) and the page's slug carries the name. Treated as navigation to a page that may name it; the maintainer's call.
- **The `pino` type in `api-reference.mdx` says `prettyPrint?: boolean | object`** where `config.ts` has `boolean | Record<string, unknown>`.

### Direction (options for the maintainer, not built)

- **`captureUnhandled`: send `uncaughtException` and `unhandledRejection` through the sinks.** Nothing in `src/` listens for either, so the record of a crash never reaches an adapter. `runJob` already builds a record without a request. Needs a rule for process-wide listeners with several plugin instances, and must leave the default exit alone. M.
- **Send what goes to `store.pino` through the transports and the file.** The FAQ says it bypasses them. The `hooks.logMethod` wrapper from plan 147 is the place. Needs a design for bindings, child loggers and recursion. M.
- **A receiver for `logixlysia/http`.** The package ships the sender only. An endpoint that accepts those batches needs a trust story, and client logging was rejected in the fourth pass. M, the maintainer's call.
- **`fileFormat: 'json'` in the `prod` and `json` presets.** Changes what existing deployments write to disk; a major.
- **Bun in the README's requirements.** Elysia 2 release candidates need Bun 1.4.4 for WebSocket routes, and the repository pins 1.3.14. Moving the pin moves every contributor.

### Findings considered and rejected

- **`AbortSignal.timeout` holding the event loop after a send**: a process that creates one with a four-second delay exits in a quarter of a second under Bun 1.3.14.
- **A negative `timeoutMs` passed to `shutdownWithin`**: `flushLogixlysia` validates it first (`validateTimeoutMs`).
- **An ignored `log()` promise rejecting**: the contract, pinned by three tests.
- **`pendingTransportWork` shared by plugin instances** and **`MemoryTransport.waitFor` timers not unref'd**: a flush that waits for another instance's sends is bounded by its deadline, and an unref'd timer would let an awaited `waitFor` end the process.
- **The `/pay` example returning failure on success** and **"an error line is never hidden"**: both read correctly at `be8daf5`.
- **A streamed response's headers not reaching enrichers**: plan 157, rejected above.

### Not audited this run

`apps/docs` outside its MDX content, `packages/bench`, `packages/video`, `apps/elysia`, the release and preview workflows, the adapter pages other than Axiom and the overview (`better-stack`, `clickhouse`, `datadog`, `hyperdx`, `loki`, `otlp`, `posthog`, `sentry`), `faq.mdx`, `examples.mdx`, `usage.mdx`, `contributing.mdx`, and the library under a real Node process. The direction auditor read the other library's docs site through search results; its README was read directly for plan 159.

## November 2026 eleventh pass (140–151): security and redaction, the file sink, WebSocket logging, the published artifact

Generated by the improve skill on 2026-11-22 from a read-only audit of this repository at commit `c019a4f`. The audit covered the areas the ninth and tenth passes did not: security and redaction, the file sink, WebSocket and stream logging, the published artifact with its tests, and the benchmark. Twelve findings became plans. The maintainer asked for each plan to be executed on its own branch with atomic commits and no attribution trailers, reviewed, and squash-merged. All twelve are merged, and issue #653, reported during the pass, was fixed alongside them.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [140](140-child-process-tests-get-their-own-timeout.md) | Tests that start a child process get their own timeout | P1 | S | — | DONE — [PR #654](https://github.com/PunGrumpy/logixlysia/pull/654) — squash-merged as `e017375` |
| [141](141-translate-time-on-pretty-pino-lines.md) | `timestamp.translateTime` formats pretty pino lines the way it formats the console line | P1 | S | — | DONE — [PR #656](https://github.com/PunGrumpy/logixlysia/pull/656) — squash-merged as `065e732` |
| [142](142-bench-consola-rows-write-every-line.md) | The benchmark's consola rows write every line, and the comparison page names the suites that exist | P2 | S | — | DONE — [PR #655](https://github.com/PunGrumpy/logixlysia/pull/655) — squash-merged as `ebe51da` |
| [143](143-wrap-ws-logs-hook-failures-and-waits-for-generators.md) | `wrapWs` logs a failed hook as an error and logs a generator hook when it finishes | P1 | M | — | DONE — [PR #664](https://github.com/PunGrumpy/logixlysia/pull/664) — squash-merged as `ce27af3`; several review rounds |
| [144](144-tail-sampling-keeps-a-failed-streams-trail.md) | `sampling.tail.status` keeps the trail of a request that ended in an error, and `tail.keep` sees the error | P1 | S | — | DONE — [PR #661](https://github.com/PunGrumpy/logixlysia/pull/661) — squash-merged as `5e225cd` |
| [145](145-file-sink-close-does-not-leak-a-descriptor.md) | A log write that races `flushLogixlysia(options, { close: true })` leaves no descriptor that a later close cannot release | P2 | S | — | DONE — [PR #662](https://github.com/PunGrumpy/logixlysia/pull/662) — squash-merged as `863219d` |
| [146](146-interval-rotation-rotates-before-the-first-line-of-a-new-period.md) | Interval rotation rotates before the first line of a new period, so that line opens the new file | P2 | S | 145 | DONE — [PR #670](https://github.com/PunGrumpy/logixlysia/pull/670) — squash-merged as `ef4558c`; several review rounds, merged in a smaller form than the plan's first implementation |
| [147](147-store-pino-masks-the-keys-auto-redact-masks.md) | With `autoRedact` on, `store.pino` masks the same keys as the plugin's own lines | P1 | M | 141 | DONE in part — [PR #667](https://github.com/PunGrumpy/logixlysia/pull/667) — squash-merged as `2437a42`; masks the first argument of a call, not bindings (see deferred findings) |
| [148](148-validation-payload-is-structured-and-masked.md) | With `logErrorPayload`, a failed validation's payload is logged as fields `autoRedact` can mask, never inside the message | P1 | S | — | DONE — [PR #660](https://github.com/PunGrumpy/logixlysia/pull/660) — squash-merged as `a4e25ed` |
| [149](149-import-survives-a-bundle-without-import-meta-url.md) | An app bundled to CommonJS imports the package and logs its requests | P1 | S | — | DONE — [PR #663](https://github.com/PunGrumpy/logixlysia/pull/663) — squash-merged as `ba66191` |
| [150](150-readme-says-what-the-package-does.md) | The README lists a memory record's real keys and says what Elysia 2 does to the types | P3 | S | — | DONE — [PR #658](https://github.com/PunGrumpy/logixlysia/pull/658) — squash-merged as `8d5268e` |
| [151](151-tests-pin-log-dir-mode-and-disable-web-socket-logging.md) | Tests pin `logDirMode` and `disableWebSocketLogging` | P3 | S | — | DONE — [PR #659](https://github.com/PunGrumpy/logixlysia/pull/659) — squash-merged as `c44d20a` |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

Outside the plans: issue #653 (with `consoleFormat: 'json'`, a `message` in the logged data that is not a string replaced the line's string `message`) was fixed in [PR #671](https://github.com/PunGrumpy/logixlysia/pull/671), squash-merged as `384126e`.

**Review record.** Each pull request was read hunk by hunk by the advisor, gated with lint, typecheck, build and the package suite, and sent to an independent reviewer (GPT-6.2 Sol) that had no history of the work. The reviewer probed inputs near the stated case and returned `REQUEST CHANGES` on most first rounds. A finding was fixed when an ordinary application could hit it or a shipped sentence was wrong, and declined with a written reason in the pull request otherwise.

Three plans did not converge as first implemented, and what ended that is worth keeping:

- **146 (interval rotation).** Checking the interval before the write exposed two edge cases: an expired empty file, and an archive that keeps an old modification time. The first implementation answered them by deleting and recreating the file and by stamping archives with `utimes`. Each round of review then found a way that machinery could lose data or needed a permission the sink may not have. The merged change does neither: an expired empty file restarts its period in memory, retention stays on the modification time the file system reports, and the docs state both. `rotation-manager.ts` is unchanged.
- **147 (`store.pino` key masking).** Two designs were rejected: one that replaced path redaction, and a 430-line descriptor walk with deferred getters, a depth limit, wrapped formatters and child-logger bookkeeping that read pino internals. The merged design is one `hooks.logMethod` and a 188-line walk that reads each object once from property descriptors, never calls a getter, does not recurse, and leaves anything that is not plain data to path redaction. Its limits are written into the configuration page, and tests pin them.
- **143 (`wrapWs`).** The generator wrapper was narrowed until it could not change what Elysia sends: only a generator exactly as a `function*` made it is wrapped. The wrapper reads nothing from the socket before the hook that `main` did not read, and a failed hook's line names the hook and the error in its message, because the file sink prints the message and not the `error` field.

A change that grows with every review round is the signal to cut its scope and document the limit, not to add another guard.

**Merge notes.** On each final head every check passed except `code/snyk`, which reported an account quota. CodeRabbit had reached its review limit on several of these pull requests. No human reviewed them before they merged; the maintainer authorised that for this run, with the admin bypass. The shell this pass ran in exports `FORCE_COLOR` and `NO_COLOR` together, which makes 27 color assertions fail locally; the suite was run with both unset, and CI is not affected.

### Deferred findings (vetted, not planned this round)

- **`store.pino` child bindings, `child.setBindings()`, `pino.base` and `mixin` fields are not key-masked** (`src/logger/index.ts`, `keyMaskingHooks` masks the first argument of a log call only). They stay on pino's path redaction, so `store.pino.child({ accessToken })` writes the value in clear text. Masking bindings means wrapping `child()` on the root, which children inherit through the prototype chain, and deciding what a child's own serializers are owed. S to M; the remaining half of plan 147.
- **A `store.pino` hook that forwards to a pino instance created elsewhere uses this logger's `errorKey`** when deciding which key the `err` serializer takes. Needs a hook that forwards to a foreign logger with another `errorKey`. S, low impact.
- **On Elysia 2, a hook result that is a thenable but not an `instanceof Promise` is logged when the hook returns** (`src/websocket/wrap-ws.ts`, `isPromise`), as on `main` before this pass; Elysia 2 awaits it, so a rejection is logged as a success. S, but the right test differs by Elysia major.
- **The async generator wrapper awaits each yielded value once more than Elysia does**, which a frame with a stateful `then` getter can observe. No report of such a frame.
- **When an interval rotation fails and the file cannot be reopened, the batch that triggered the rotation is rejected** (`src/output/file-sink.ts`, `flushBatch`). Before plan 146 that batch was written through the handle that was still open and every later batch was rejected. Keeping the old handle open across the rename would save that one batch. S, failure path only.
- **`ensureOpen` does not close the handle it opened when `handle.stat()` throws** (`src/output/file-sink.ts`). One leaked descriptor per occurrence; predates this pass. S.
- **The file sink keeps writing to its open handle after another process renames or replaces the path**, until the next rotation. Predates this pass. M: reopen on an inode change.
- **`consoleFormat` in `configuration.mdx` and "JSON console lines" in `features/presets.mdx` call the JSON line "the record a transport receives"**. The line owns `timestamp`, `level` and `message`, so the two differ for data keys of those names. One sentence in each page.
- **The suite fails 27 color tests when `FORCE_COLOR` and `NO_COLOR` are both set in the environment** (`__tests__/logger/colors.test.ts`, `commonjs-bundle.test.ts`, `errors-subpath.test.ts`, `bundled-app.test.ts`). The tests should clear both variables for the child processes and assertions that depend on them. S.

## November 2026 ninth pass (114–116): source audit after the 6.11–6.14 releases

Generated by the improve skill on 2026-11-20 from a read-only audit of this repository at commit `1e4f7cc` (`origin/main` after #639 and the 6.14.0 release). The last full audit of correctness and security was the fourth pass at `e27dd76`; passes five to eight built features and ran none. Five read-only auditors covered the plugin core, the adapters and transport queue, redaction with file output and enrichers, tests with performance, dependencies and tooling, and docs with direction. The advisor re-read every cited range against the code at `1e4f7cc` and ran a probe where reading did not settle it. Much of what came back did not hold: of 30 findings, six went into the three plans, eleven are rejected below, and the rest are deferred with evidence or listed as direction. Baseline at `1e4f7cc` with the locked install: lint, typecheck and build exit 0, 1192 tests pass in 97 files.

The run was not interactive, so the three plans are the advisor's pick by leverage rather than a maintainer selection. The maintainer asked for each plan to be executed on its own branch with atomic commits and no attribution trailers, reviewed, and squash-merged. All three were merged on 2026-11-21.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [114](114-transport-min-level-validated-at-startup.md) | A hand-written transport with an unknown `minLevel` is rejected when the plugin is created (it was accepted and then received every level) | P1 | S | — | DONE — [PR #641](https://github.com/PunGrumpy/logixlysia/pull/641) — squash-merged as `e6a9be3`; 1239 tests |
| [115](115-otel-trace-flags.md) | `logixlysia/otel` adds the active span's `trace_flags` and `trace_sampled`, so OTLP and HyperDX records carry `flags` on the SDK path | P2 | S | — | DONE — [PR #642](https://github.com/PunGrumpy/logixlysia/pull/642) — squash-merged as `4ced623`; 1242 tests |
| [116](116-skill-and-usage-docs-accuracy.md) | The agent skill and the usage page say what the code does: a handler's lines do not replace the request's final line, a server error's stack reaches transports, `logixlysia/http`, `logixlysia/testing` and six newer options are in the skill | P2 | S | — | DONE — [PR #643](https://github.com/PunGrumpy/logixlysia/pull/643) — squash-merged as `e561b68`; docs only |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

No two plans share a file, so they run in any order and merge in any order.

**Review record (2026-11-21).** One executor per plan in its own worktree cut from `origin/main`. The advisor read every hunk, re-ran lint and typecheck on each branch and the package suite on 114 and 115, then sent each branch to GPT-6.2 Sol with no history, so this pass has the cross-family review the eighth pass lacked. 114 and 115 were approved in one round. On 114 two nits were declined: `String(minLevel)` throws a plain `TypeError` for an object with no callable `toString` before the named error is built (the value is still rejected at startup), and one assertion repeats another. On 115 two nits were taken, and one mattered: the flags-byte test used `0xab`, which also passes when `trace_sampled` is computed as "flags are non-zero"; it now uses `0xaa` and expects `false`.

116 took three rounds, and what the reviewer found was wrong in the text plan 116 specifies, not in the executor's work: a `sampling.tail.keep` example whose `tail.status: 400` already kept every request the predicate could rescue, a `/pay` example that returned failure on success, a caught string described as serialized like a thrown error, `runJob` described as writing through every sink whatever the filter and sampling say, "the access line" where a thrown error gets an error line, and a stack sentence that was wrong for the JSON console line. Rounds two and three narrowed the last two: a thrown `status()` result below 400 is a response and gets the access line, and a validation error carries no stack while `logErrorPayload` is off. Both were observed on a server started from the branch before the sentences changed. The third verdict still asked for those two changes; they were made as asked and no fourth round ran. Two reviewer nits on 116 were declined: saying that `trace_flags` is left out for a span without a flags byte (every conforming span context has one), and the `accessLine` wording listed under the deferred findings. The merged files, not the excerpts in plan 116, are the reference. A docs plan that states behaviour needs a probe for each sentence in its done criteria, as a code plan needs a test.

**Merge notes.** `main` moved twice during the run: #632, #634, #635 and #636 landed together, then #631 and #637. 114 was rebased both times, the second because #631 edits `features/transports.mdx`, which 114 also changes; there was no conflict. 115 was rebased onto 114's merge and 116 onto 115's. 116 gained two things from `main`: a section on `logixlysia/testing`, which #631 added, and the two fields 115 adds, in its `logixlysia/otel` sentence. On each final head every check passed except `code/snyk`, which reported "Code test limit reached", an account quota. CodeRabbit had used up its free reviews and reviewed none of the three. No human reviewed the PRs before they merged; the maintainer authorised that for this run.

### Deferred findings (vetted, not planned this round)

Each was confirmed by the advisor; the verdict says why it waits.

- **`aiMiddleware` records nothing for a call whose result has no `usage`** (`src/ai.ts:155-190`: `usage.inputTokens.total` throws inside the recording `try`, so not even `calls` is counted). Probed: a result without `usage` merges nothing, and a result in the older flat shape (`usage.inputTokens` a number, `finishReason` a string) records the call with no tokens and no finish reason. The AI SDK's current spec requires `usage`, so no conforming provider triggers it. S; pairs with issue #627, which waits on the maintainer.
- **`wrapWs` writes the lifecycle line as soon as a hook returns a generator** (`src/websocket/wrap-ws.ts:68-74` defers only for a `Promise`), so a `message` hook that streams replies is logged before its body runs and a failure inside it is logged as success. M, MED risk; no report of it in use.
- **A file write that races `flushLogixlysia(options, { close: true })` reopens the file on a sink that is no longer registered** (`src/output/file-sink.ts:195-201` clears the handle and awaits the close before `sinks.delete`, and `ensureOpen` reopens on a null handle). One leaked descriptor per occurrence, at shutdown only. S.
- **`closeTransports` does not wait for in-flight `log()` promises** (`src/output/index.ts:140-142`, where `flushTransports` does). Only a `log()` started between the flush and the close is missed, and the built-in adapters drain in `close()` themselves. S, low impact.
- **The Elysia 2 half of the peer range is tested but never typechecked** (`validate.yml:114`, "No typecheck: the package's types are written against Elysia 1.4"). A type-level break for Elysia 2 users would ship green. Needs a second `tsconfig` and a workflow edit, which the agent token cannot push.
- **Three small costs on the request path**: the access line passes a copy of the context that `writeRecord` then deep-merges with the same bag (`src/index.ts:588-591`, `src/logger/emit.ts:197-200`); `closeRequest` clones the bag to read `requestId` (`src/index.ts:543`); `toRecordMeta` is built twice when the JSON console line and a transport are both on, and the timestamp pattern is re-resolved for every text line (`src/logger/create-logger.ts:124-147`). Each is below a microsecond for a small context. Not worth a plan without a bench number; fold into the next change that touches these lines.
- **`an app bundled into one file > logs through pino-pretty with prettyPrint` failed in two of three full-suite runs while a docs build and four readers shared the machine** (5.8 s against Bun's 5 s default; 0.3 s when idle, and green in the last 25 runs on `main`). An explicit timeout on the two spawning tests would end it. Recorded, not planned: no CI failure.
- **`AGENTS.md` said "`dist/` for 15 entries" when the build had 16.** Closed during the run: #631 rewrote the line, which now says 17.
- **The `/pay` example in `features/request-context.mdx` returns `{ success: false }` whether or not `charge()` throws** (line 102 at `e561b68`). 116 fixed the skill's copy; the page was outside its three files. One line.
- **"A thrown error is never hidden" by `logFilter.accessLine` leaves out a thrown `status()` result below 400** (`features/filtering.mdx:86` and `skills/logixlysia/SKILL.md:424`). `finishRequest` writes the access line for it (`src/index.ts:641-647`), so `accessLine` can hide it. The reviewer of 116 raised it in every round as a nit. One clause in two files.
- **`bun audit` reports 126 advisories**, all in docs, bench, video and changesets tooling except one moderate (`fast-copy` through `pino-pretty`). None is in code the package ships.

### Direction (options for the maintainer, not built)

- **One accumulator for AI totals, and per-call numbers on late lines.** `mergeAIMetrics(log, …)` and `mergeAIMetrics(store.logger, request, …)` fold into different totals (`src/ai.ts:88-102`, issue #627), and a late `ai` line carries cumulative totals, so a sink that sums lines double-counts. Keying the totals on the request for both forms is S; changing what the late line carries alters dashboards built on the documented behaviour, so it is a minor bump and the maintainer's call.
- **A bounded `close()`.** Deferred in passes three, four and seven: an awaited `flush()` or `close()` keeps a retry backoff alive with no total budget (about 75 s per batch in the worst case). Every adapter now runs through `createHttpTransport`, so one abort signal in the retry loop covers all ten. Needs a written rule for what `onDropped` reports for an aborted batch. M.
- **`SECURITY_MODEL.md` lists one control.** The code enforces more: `redactPatterns`, `logErrorPayload` off by default, query strings stripped from transport URLs unless `logQueryParams`, adapter endpoints limited to `http(s)` with no redirects, control characters escaped in every text sink, depth caps, and `0o600` log files. Listing them stops reviewers re-reporting them as gaps. S, and the file is one day old, so it is left to its author.
- **A note that `{ip}` is client-controlled without a trusted proxy.** `getIp` takes the first `x-forwarded-for` hop (`src/logger/create-logger.ts:149-155`); `geoEnricher`'s doc states the trust assumption and the `{ip}` docs do not. A sentence in `configuration.mdx`; #635 edited the page during the run and did not add it.

### Findings considered and rejected

- **A raw DEL or C1 byte in the request path reaching the console**: `new URL` and `Request` percent-encode every code point above `~` in the path and query (`/x%7F%C2%9By` was observed for `\x7f\x9b`).
- **`NaN` or `Infinity` in `meta` producing an invalid OTLP `doubleValue`**: `snapshotMeta` round-trips each value through JSON when the adapter receives it, so a non-finite number is already `null` and `flattenMeta` drops it.
- **Card numbers separated by `.`, `/` or `_`**: joining digits across `.` would run the Luhn check on every stringified float with 13 or more digits (`1234.567890123456`) and mask one in ten. Space and dash stay the only separators.
- **A card number glued to a letter (`…1111x`)**: pinned as not a card by `redact-table.test.ts:41`, on purpose.
- **Pattern-redacting `Map` keys and query parameter names**: keys are names the developer chose, and object keys are not scanned either.
- **`parseSize('1e3')` and `'0x10'` being accepted**: both are the number of bytes they spell; nobody is misled.
- **`parseRequestUrlOnce` parsing "K+2 times"**: the two extra call sites run only with `logFilter.accessLine` or `sampling` configured; the default path parses once per line.
- **`useLogger()` outside a request growing the AI totals forever**: the entry is one map of at most twelve keys.
- **An error thrown after the wrap wrote the final line**: no Elysia path was found that calls `onError` on the wrapped path after `fetch` resolved; streamed bodies record their own error.
- **One rejected task stopping the desertant queue**: the task closure catches everything; unreachable.
- **`meta` shared by every transport in one emit**: the built-in adapters copy it; a transport that mutates its argument is the transport's bug.
- **Secrets and prompt-injection content**: none found in the tree.

### Earlier follow-ups this pass found closed

From the eighth pass's open list: the handler line replacing the access line (#620), the JSON line without `service` (#621), `NO_COLOR` (#622), card numbers written one digit at a time (#624, and the 15- and 16-digit cases are pinned in `redact-table.test.ts`), and the redaction cost under `prod` (#625; #632, which covers the rest, merged during the run).

### Not audited this run

`apps/docs` outside its MDX content, `packages/bench`, `packages/video`, `apps/elysia`, the release and preview workflows beyond a read, vendor wire formats other than OTLP, the test files beyond the ones a finding touched, and the library under a real Node process. `integrations/pino.mdx`, `integrations/desertant.mdx`, the nine adapter pages and five feature pages (`enrichers`, `log-levels`, `log-rotation`, `request-id`, `startup`) were not checked against the code.

## November 2026 eighth pass (102–113): performance, first-run experience and console output

Run on 2026-11-12 from commit `cb94f3b` under poteto-mode. The maintainer asked for the package to beat the sibling logging library named as the example on performance, developer experience and output (it is not named in any artifact here, by request; pages that already compare the two were left alone). Each plan has its own PR and its plan file arrives with that PR, so its plan file landed with it. All twelve were squash-merged on 2026-11-12 after the maintainer said to land them.

### Execution order & status

| Plan | Title | Release | Depends on | Status |
| --- | --- | --- | --- | --- |
| [102](102-fair-request-timing.md) | The bench times every library until its log line is written, and adds a `prod` case and a bare Elysia case | none | — | DONE — [PR #610](https://github.com/PunGrumpy/logixlysia/pull/610) merged |
| [103](103-redaction-fast-path.md) | `autoRedact` costs less per request: headers redacted on first read, patterns skipped when the text cannot match | patch | — | DONE — [PR #613](https://github.com/PunGrumpy/logixlysia/pull/613) merged |
| [104](104-lazy-pino-import.md) | pino loads on first use and still lands in bundled apps; no inline sourcemaps in the tarball | patch | — | DONE — [PR #609](https://github.com/PunGrumpy/logixlysia/pull/609) merged |
| [105](105-log-context-through-setup-plugin.md) | `log` reaches routes behind a setup plugin and nested groups | patch | — | DONE — [PR #611](https://github.com/PunGrumpy/logixlysia/pull/611) merged |
| [106](106-use-logger-fallback-warning.md) | `useLogger()` warns once when it falls back without `useAsyncLocalStorage` | patch | — | DONE — [PR #606](https://github.com/PunGrumpy/logixlysia/pull/606) merged |
| [107](107-console-error-cause.md) | The console tree prints `Caused by:` for up to three causes | patch | — | DONE — [PR #607](https://github.com/PunGrumpy/logixlysia/pull/607) merged |
| [108](108-file-log-line-format.md) | The log file line carries timestamp, level, status and context | minor | — | DONE — [PR #608](https://github.com/PunGrumpy/logixlysia/pull/608) merged |
| [109](109-accurate-quick-start-and-output.md) | The quick start runs as written and shows real output; Usage is the second docs page | patch | — | DONE — [PR #612](https://github.com/PunGrumpy/logixlysia/pull/612) merged |
| [110](110-json-preset-console-lines.md) | `preset: 'json'` and `'prod'` print one JSON line per record; `consoleFormat` picks the format | minor | — | DONE — [PR #614](https://github.com/PunGrumpy/logixlysia/pull/614) merged |
| [111](111-level-word-without-colors.md) | Without colours the level is a word (`INFO`, `WARN`, `ERROR`, `DEBUG`) | minor | 107 | DONE — [PR #615](https://github.com/PunGrumpy/logixlysia/pull/615) merged |
| [112](112-short-timestamp-and-single-error-message.md) | A terminal shows a short local time, and an error message prints once | minor | 111 | DONE — [PR #616](https://github.com/PunGrumpy/logixlysia/pull/616) merged |
| [113](113-context-depth-and-value-truncation.md) | `contextDepth` defaults to 2, and a terminal shortens a long string value | minor | 112 | DONE — [PR #617](https://github.com/PunGrumpy/logixlysia/pull/617) merged |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

**Review record (2026-11-12).** One executor per plan in an isolated worktree, Sonnet for the routine plans and Opus for 103, 104, 110 and the 111–113 stack. The coordinator read every source hunk, re-ran typecheck, build and the full suite on each branch, ran a hand-written probe against each change, and ran root lint on all twelve branches once the worktrees were gone (exit 0 on each). One plan was sent back: the first 104 loaded pino with `createRequire`, which hid it from bundlers, and an app built with `bun build` failed with `Cannot find package 'pino'`. The second round loads it through a small CommonJS file and adds a test that bundles an app and runs it where pino cannot be resolved. Every executor and the reviewer were Claude models, so agreement between them is weaker evidence than a cross-family review. Commits are unsigned.

**Measured (2026-11-12).** The request-path bench from 102, five alternating rounds between the 102 branch alone and a local merge of 102–110, Node under vitest, machine load 15 to 18. Median operations per second: the default config 98.2k before and 94.4k after, `preset: 'prod'` 36.6k before and 48.6k after, the two other Elysia logging plugins 70.7k and 60.5k on the merge, bare Elysia 177k. The default config stays ahead of both plugins. `prod` gained a third and is still behind both: it redacts every record and they redact nothing in this bench. The 4% drop on the default config matches the drift on cases no plan touched, so it is not attributed to a plan.

**Merge notes.** The nine plans with no overlap merged as reviewed. The rest were rebased into one line on `main` (103, 110, then 111 to 113) and each layer re-ran lint, typecheck, build and the full suite before it merged, ending at 1117 passing. The overlaps were a few lines each. 103 and 108 both edited the imports of `src/output/file.ts`, and the 103 test now matches the file line format 108 introduced. After 103 and 110, `formatJsonLine` takes `LoggedRequest` and the `prod` case in `redacted-request-consumers.test.ts` reads the JSON line. The 111–113 stack overlapped 109 in `features/formatting.mdx` and 110 in `src/types/config.ts`, and the text-line expectations in `json-console.test.ts` and the package README now show the level word.

### Considered and rejected

- **Skipping the card-number scan when a string has no long digit run**: the prototype missed digits separated by spaces, so 103 keeps the scan and only skips strings shorter than 13 characters.
- **Skipping hostname and fragment redaction on the request URL**: no proof that every match is elsewhere, and the saving was small.
- **JSON lines on stdout only**: 110 keeps `WARNING` and `ERROR` on stderr, the same as the text line, so a deploy that splits streams sees no change.
- **Handling `NO_COLOR`**: the code and chalk both ignore it today. Honouring it changes every coloured token, so it is a plan of its own.

### Open follow-ups, vetted and not planned

- **A handler's `log.info` line replaces the access line, and under `consoleFormat: 'json'` that record has no `status`.** The text line prints `200` for it. Someone querying production logs by status loses every request whose handler logged. Seen on `main` and on the 110 branch.
- **`prod` is still slower per request than both other plugins.** After 103, what remains is URL parsing in `redactRequestUrl` and the request ID.
- **Digits spaced one by one stop matching as a card number past 13 digits.** Reported by the 103 executor and not reproduced by the reviewer.
- **The JSON line has no `service` field**, because transports never carried one.
- **Import time**: the 104 executor measured 128.7 ms to 106.3 ms of CPU under Bun. The reviewer did not re-measure it, and the 65 ms target set for this pass was not met.

### Not audited this run

No audit of security, dependencies or the adapters ran. The bench file still imports the compared libraries by package name, as it did before.

## November 2026 seventh pass (097–101): the open follow-ups, measured against the reference library

Generated by the improve skill on 2026-11-08 at commit `91fd02f`. A direction pass with no fresh audit: the advisor re-read the feature list of the sibling logging library the maintainer named as the example (it is not named in any artifact here, by request), checked what the six earlier passes left open against this code, and put a shortlist of nine items to a poteto-mode co-decider (Opus, read-only), which ran twelve probes on Bun 1.3.14, Elysia 1.4.30 and `ai` 7.0.114 and ruled on each. It shipped five, widened one (every error record carries `message`, not only plain objects), folded one into another, deferred the playground, and left the earlier rejections standing. Baseline at `91fd02f`: 864 tests pass.

The maintainer asked for the series to run end to end (`/improve`, then `/full-send`, then `/babysit-pr`), with poteto as a co-decider and Claude in place of GPT as the second reviewer.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [097](097-plain-object-error-record.md) | Every logged error record carries `message`; a thrown plain object logs its own fields instead of `[object Object]` | P1 | S | — | DONE — [PR #597](https://github.com/PunGrumpy/logixlysia/pull/597) — squash-merged 2026-11-08 as `d411642` |
| [098](098-error-at-on-console.md) | The console tree says where a server error was thrown (`error.at`) | P1 | S | — | DONE — [PR #598](https://github.com/PunGrumpy/logixlysia/pull/598) — squash-merged 2026-11-08 as `fcad3d8` |
| [099](099-ai-middleware-records-failures.md) | `aiMiddleware` records a failed model call (`ai.errors`, `finishReason: 'error'`) | P1 | S | — | DONE — [PR #599](https://github.com/PunGrumpy/logixlysia/pull/599) — squash-merged 2026-11-08 as `2351f8f` |
| [100](100-queue-evicts-quieter-entries.md) | A full adapter queue keeps the louder entry; one `LOG_LEVELS` table; `logixlysia/http` exports `LogLevel` | P1 | S | — | DONE — [PR #595](https://github.com/PunGrumpy/logixlysia/pull/595) — squash-merged 2026-11-08 as `775b66a` |
| [101](101-errors-subpath.md) | `logixlysia/errors` ships `HttpError` and `isHttpErrorPayload` with no dependencies | P2 | S | — | DONE — [PR #596](https://github.com/PunGrumpy/logixlysia/pull/596) — squash-merged 2026-11-08 as `76aaa36` |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

**Review record (2026-11-08).** Sonnet executors in isolated worktrees for 097, 098, 100 and 101, Opus for 099, every branch from `91fd02f`. The reviewer read every hunk against its plan and re-ran lint, typecheck, build and the full suite in each worktree, then handed each batch to one Claude Fable reviewer with no conclusions attached. Fable found two real gaps, each fixed by a test that failed first: the plain-object branch of 097 copied the raw `cause`, which defeated the three-level cap and let a self-referencing object break a transport's `JSON.stringify`; and 098's frame regex cut a path at a space. A second Fable round approved the 097 fix and named one residual case, a plain object that references itself through a key other than `cause`, declined as a follow-up because a cyclic `context` bag already has the same exposure and the built-in adapters snapshot with a cycle-safe serializer. Fable also confirmed 099's one deviation from its plan: the settled flag in the stream's `cancel`, without which a client cancel would record a spurious failure. CodeRabbit reviewed #595 and #596 with no findings and was out of quota for the rest. Branch protection requires one approving review the author cannot give, so the maintainer approved `--admin` for this series when asked. #595 merged first; the rest were updated from `main` once, went green, and were merged as they came in, each behind only sibling merges on disjoint files. The combined `main` at `2351f8f`: lint, typecheck and build exit 0, 985 tests pass. Commits are unsigned.

No two plans share a file, so all five run in parallel worktrees from `91fd02f`. Only 101 changes the API snapshot. 097 and 098 both change the console error tree, in different files; whichever merges second re-runs the suite.

### Considered and rejected

- **`name: 'Object'` on a logged plain object**: nothing reads it, and the object's own `name` survives the spread.
- **A string preview of a thrown plain object**: it would carry values past key-based redaction; the object is kept as an object instead.
- **Documenting the queue ceiling instead of eviction**: an `ERROR` lost to a `DEBUG` burst is the one line the operator needed.
- **The playground showing `HttpError`, `requestId`, sampling, enrichers and transports**: users never see it, the recording is a per-PR artifact, and each route costs tape height; the earlier note that it lacks `useLogger` was stale.
- **`close()` aborting a pending retry backoff**: not planned, but the earlier premise was wrong: `flushLogixlysia` awaits `flushAll` with no race, so it is unbounded too, and plan 079's ref'd timer keeps the process alive. The fix is an abort design, recorded here for a later pass.
- **The `useAsyncLocalStorage` leak on nested `app.handle()` with `aot: false`**, the wide-event default, error catalogs, sealing after emit, `fork`, a memory transport, config-file discovery and a CLI: stand as rejected or deferred in the earlier passes.

### Open follow-ups, vetted and not planned

- **A logged plain object is treated like a context bag.** Since 097, its own fields reach transports as they are, so a self-reference through a key other than `cause`, or an own `toJSON` that returns a sensitive value under another name, bypasses the depth cap and key-based redaction the same way a `mergeContext` bag already does. The built-in adapters snapshot with a cycle-safe serializer; a hand-written transport that calls `JSON.stringify` is the exposure. Dropping function fields and running the copy through the cycle-safe serializer is the likely shape; it needs a design that keeps `Date` values.
- **The "fails mid-way" stream test fails before any chunk is delivered.** `controller.error()` in `start` clears the queue, so the test pins the error reaching the caller and one `errors`, not that earlier chunks survive. Passthrough is pinned separately; a pull-based fixture that errors after one chunk would say what the name says.
- **`flush()` after an eviction** counted the evicted entry as settled, so evictions after a pending `flush()` could satisfy it early. Fixed with a failing-first test in [PR #602](https://github.com/PunGrumpy/logixlysia/pull/602), together with the `isHttpErrorPayload` docs example, which now reads a plain-text `HttpError` body too. Both came from CodeRabbit's review of this record.

### Not audited this run

Everything outside the items above: no new audit of correctness, security, performance, tests or dependencies ran. Existing docs pages that name the reference library were left alone.

## November 2026 sixth pass (089–096): features chosen against the reference library

Generated by the improve skill on 2026-11-06 at commit `0873da0`. A direction-only pass: no fresh audit of correctness, security or performance ran. The advisor read the feature list of a sibling logging library the maintainer named as the example (it is not named in any artifact here, by request), checked seven candidate gaps against this code, and put them to a poteto-mode co-decider (Opus), which ran probes on Bun 1.3.14 and ruled on each. It shipped all seven, changed the API of five, and added one (`stack`) that a probe exposed. Baseline at `0873da0`: 864 tests pass.

The maintainer asked for the series to run end to end (`/improve`, then `/full-send`, then `/babysit-pr`), with poteto as a co-decider and Claude in place of GPT as the second reviewer.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [089](089-transport-min-level.md) | `minLevel` on a transport and on every adapter, validated at creation | P1 | S | — | DONE — [PR #586](https://github.com/PunGrumpy/logixlysia/pull/586) — squash-merged 2026-11-06 as `26ab23b` |
| [090](090-request-coherent-head-sampling.md) | Head sampling rolls once per request, so the rate is honest and a trail is whole | P1 | S | — | DONE — [PR #587](https://github.com/PunGrumpy/logixlysia/pull/587) — squash-merged 2026-11-06 as `ab89c27` |
| [091](091-deep-merge-context.md) | `mergeContext` and per-line context merge nested plain objects; `DeepPartial` types | P1 | S | — | DONE — [PR #588](https://github.com/PunGrumpy/logixlysia/pull/588) — squash-merged 2026-11-06 as `a850609` |
| [092](092-redact-patterns.md) | `redactPatterns` masks custom value shapes | P1 | S | — | DONE — [PR #589](https://github.com/PunGrumpy/logixlysia/pull/589) — squash-merged 2026-11-06 as `64508cb` |
| [093](093-error-stack-for-transports.md) | Server errors carry `stack` to transports | P1 | S | — | DONE — [PR #590](https://github.com/PunGrumpy/logixlysia/pull/590) — squash-merged 2026-11-06 as `399797c` |
| [094](094-public-http-transport.md) | `logixlysia/http` exports `createHttpTransport` and `entryText` | P2 | S | 089 | DONE — [PR #592](https://github.com/PunGrumpy/logixlysia/pull/592) — squash-merged 2026-11-06 as `71b77c8` |
| [095](095-log-error-takes-unknown.md) | `log.error(err)` takes whatever you caught | P1 | S | 091 | DONE — [PR #591](https://github.com/PunGrumpy/logixlysia/pull/591) — squash-merged 2026-11-06 as `7425808` |
| [096](096-ai-middleware.md) | `aiMiddleware(log)` records AI SDK usage, streams included; `mergeAIMetrics(log, metrics)` | P2 | M | 095 | DONE — [PR #593](https://github.com/PunGrumpy/logixlysia/pull/593) — squash-merged 2026-11-06 as `bb7946c` |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

**Review record (2026-11-06).** Sonnet executors in isolated worktrees for 089–095, Opus for 096. The reviewer read every source hunk against its plan and re-ran lint, typecheck, build and the full suite in each worktree, then handed diffs and plans to one Fable reviewer per batch, with no conclusions attached. Fable approved 089–095 with docs and validation nits, taken where they were true (`/\b/` passing validation, a stale Elasticsearch example), and asked for changes on 096: a job reported usage twice, and the docs made two false claims. CodeRabbit found two real gaps on #586 (the guide's `Transport` type, and `minLevel: 'error'` failing open against a documented promise, which overturned the co-decider's "no validator" ruling) and one on #593: `log` and `useLogger()` were different objects, so a later merge overwrote the totals. Each code fix was proved by a test that failed first. Branch protection requires one approving review the author cannot give, so the maintainer approved `--admin` for this series when asked. Each PR was updated with `main` and went green again before its merge.

### Considered and rejected

- **`withMinLevel` wrapper**: a field on `Transport` is enough, and a wrapper hides it from the output layer.
- **`replacement` functions and opt-in redaction built-ins**: `redactPatterns` covers the need.
- **Per-route service names, an enricher `overwrite` option, sealing a logger after emit with a warning, `waitUntil` integration**: an enricher, later-wins merging, the late `ai` line and `flushLogixlysia` already cover these.
- **Cost tables, prompt and tool capture in `aiMiddleware`**: out of scope for a logging plugin's first version.
- **Holding the access line until a `Response` body ends**: risks zero-copy file responses (inferred). It belongs on the Elysia 2 `next` line, where the late `ai` line could be deleted.

### Open follow-ups, vetted and not planned

- **A caught or thrown plain object logs `[object Object]`.** Stringifying it would put values past key-based redaction, so it needs a design.
- **`aiMiddleware` leaves no trace of a failed call.** An `error` part or a stream that throws records nothing, and the access line stays 200.
- **Late `ai` lines carry cumulative totals**, so a sink that sums lines double-counts. Documented.
- **`logixlysia/http` does not re-export `LogLevel`.** `LogEntry['level']` names it.

### Not audited this run

Everything outside the items above. Existing docs pages and source comments that name the reference library were left alone, except the two lines plan 096 rewrote.

## November 2026 fifth pass (086–088): the direction items from the fourth pass

Generated by the improve skill on 2026-11-06 at commit `1f1d591`. No fresh audit ran: the source diff since the fourth pass was one Netlify geo fix and `replaceAll` swaps, read in full, and the fourth pass already held vetted direction items and deferred findings measured against a sibling logging library the maintainer named as the example (it is not named in any artifact here, by request). The advisor re-read the cited code and put a shortlist of seven items to a poteto-mode co-decider (Opus), which opened the code, ran probes on Bun 1.3.14, and ruled on each: it renamed `include`/`exclude` to `logFilter.accessLine`, renamed the job API to `runJob`, dropped `stats()` and `fork`, and caught the second cause of the `WS` label bug in `redactRequest`. Baseline at `1f1d591`: lint, typecheck and build exit 0, 799 tests pass.

The maintainer asked for the series to run end to end (`/improve`, then `/full-send`, then `/babysit-pr`), with poteto as a co-decider and Antigravity (Gemini 3.8 Flash) as the non-Claude reviewer in place of GPT.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [086](086-access-line-path-filter-and-tail-keep.md) | `logFilter.accessLine` hides the access line by path, `sampling.tail.keep` takes a predicate, six config sub-types are exported from the root | P1 | M | — | DONE — [PR #581](https://github.com/PunGrumpy/logixlysia/pull/581) — squash-merged 2026-11-06 as `d0f3a8b` |
| [087](087-adapter-on-dropped.md) | Adapters and `withRedaction` report lost records through `onDropped({ count, reason })` | P1 | S | — | DONE — [PR #582](https://github.com/PunGrumpy/logixlysia/pull/582) — squash-merged 2026-11-06 as `666861e` |
| [088](088-run-job-and-synthetic-request-label.md) | `plugin.runJob(name, fn)` logs work outside a request through every sink; WebSocket lines say `WS`, not `GET`; a capture-transport docs snippet | P1 | M | 086 | DONE — [PR #584](https://github.com/PunGrumpy/logixlysia/pull/584) — squash-merged 2026-11-06 as `7abac9d` |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

**Review record (2026-11-06).** Three Sonnet executors, one isolated worktree each; 086 and 087 from `1f1d591`, 088 from `d0f3a8b` and rebased on `666861e` before its PR. No STOP condition fired. The reviewer read every source hunk against its plan and re-ran lint, typecheck, build and the full suite in each worktree, then handed the diffs and plans to one Gemini 3.8 Flash reviewer on Antigravity in two batches, which approved all three with no findings. CodeRabbit left one trivial note on #582 (declined with a written reason) and hit its free OSS quota on #584. All 22 checks were green on the latest head of each PR. Branch protection requires one approving review the author cannot give, so the maintainer approved `--admin` for this series when asked; #582 was updated with `main` and went green again before its merge. The combined `origin/main` at `7abac9d`: lint, typecheck and build exit 0, 864 tests pass. The changesets bot's "Version Packages" (#583) is left for the maintainer. Commits are unsigned (`-c commit.gpgsign=false`), as in the earlier passes.

### Items from the fourth pass this closes

From its deferred list: the count half of "Loss is never quantified" (reporter consolidation, `pendingTransportWork` eviction and the desertant once-per-record report stay open), six config sub-types not exported, and `wrapWs` lines labelled `GET`. From its direction list: path include/exclude and a tail predicate, log outside a request, and the capture transport snippet. Every other fourth-pass item stands.

### Considered and rejected

- **`stats()` on adapters**: a three-line `onDropped` callback builds it.
- **`fork(label, fn)`**: `mergeContext` covers it, and `runJob` is callable from a handler.
- **`logixlysia/testing` subpath**: a five-line capture transport in the docs serves the same need.
- **A plugin-free `runJob`**: `logixlysia(config)` builds without listening, and the package root imports elysia anyway.

### Not audited this run

Everything outside the items above: this pass built from earlier findings and ran no new audit of correctness, security, performance, tests or dependencies.

## October 2026 fourth pass (077–085): source review after plans 070–076

Generated by the improve skill on 2026-10-30 from a full read-only audit of this repository at commit `e27dd76` (`origin/main` after #543–#551 and the 6.10.7 release). Four read-only auditors (three Sonnet, one Opus) covered the plugin core, the adapters and file output, tests and docs, and product direction measured against a sibling logging library the maintainer named as the example (it is not named in any artifact here, by request). The advisor re-read every cited range against the code at `e27dd76`, dropped what did not hold, and selected nine plans by leverage with the poteto-mode principles as the tie-breakers: eight are S, one is M; each deletes or narrows where it can and ends in a check a reviewer can re-run. Baseline at `e27dd76` with the locked install: lint, typecheck and build exit 0, 758 tests pass.

The maintainer asked for the series to run end to end (`/improve`, then `/full-send`, then `/babysit-pr`), with poteto as a co-decider and Antigravity (Gemini 3.8 Flash) as the non-Claude reviewer in place of GPT. Plans are partitioned by file ownership and run in parallel, one executor (Sonnet) per plan in its own worktree, every branch cut from `e27dd76`.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [077](077-transport-url-honours-log-query-params.md) | Transports: `request.url` loses its query string unless `logQueryParams` is on (OAuth codes and signed-URL tokens reached every adapter while the console and file dropped them) | P1 | S | — | DONE — [PR #552](https://github.com/PunGrumpy/logixlysia/pull/552) — squash-merged 2026-10-30 as `cf52f7b` |
| [078](078-with-redaction-does-not-await-delivery.md) | Desertant: `withRedaction` hands records to the wrapped transport without awaiting its batch (measured 1705 of 3000 records dropped at 1000/s with a 200 ms round trip) | P1 | S | — | DONE — [PR #553](https://github.com/PunGrumpy/logixlysia/pull/553) — squash-merged 2026-10-30 as `0ad5167` |
| [079](079-adapter-retry-keeps-awaited-flush-alive-and-bounds-error-body.md) | Adapters: an awaited `flush()`/`close()` keeps the retry timer alive (the unref from 072 let a process exit mid-backoff and lose the batch); an error body is read to 1 KB (1.7 GB RSS repro) | P1 | S | — | DONE — [PR #560](https://github.com/PunGrumpy/logixlysia/pull/560) — squash-merged 2026-10-30 as `ffd2a30` |
| [080](080-otlp-native-trace-ids-and-otel-enricher.md) | OTLP and HyperDX set native `traceId`/`spanId`/`flags` from the context; `logixlysia/otel` gains `otelEnricher()` | P1 | S | — | DONE — [PR #559](https://github.com/PunGrumpy/logixlysia/pull/559) — squash-merged 2026-10-30 as `0d64086` |
| [081](081-unwrapped-error-logs-the-status-the-client-got.md) | Plugin: on the `aot: false` path an error mapped by a later `onError` logs the status the client got (418 was logged as `ERROR 500`) | P2 | M | — | DONE — [PR #558](https://github.com/PunGrumpy/logixlysia/pull/558) — squash-merged 2026-10-30 as `2a4d281` |
| [082](082-ai-metrics-accumulate-across-calls.md) | AI: `mergeAIMetrics` sums usage across calls in one request via a per-field combine table | P2 | S | — | DONE — [PR #557](https://github.com/PunGrumpy/logixlysia/pull/557) — squash-merged 2026-10-30 as `98b7487` |
| [083](083-bound-request-strings-before-regex.md) | Sampling and enrichers: reject globs with more than two single `*` in a segment, skip path rules over 2048 chars, parse 512 chars of a user agent (polynomial and quadratic backtracking measured) | P2 | S | — | DONE — [PR #554](https://github.com/PunGrumpy/logixlysia/pull/554) — squash-merged 2026-10-30 as `7f2ce8d` |
| [084](084-error-cause-on-the-log-line.md) | Errors: the error line carries `error.cause` (three levels), `HttpErrorInit` accepts `cause`, never in the response | P2 | S | — | DONE — [PR #555](https://github.com/PunGrumpy/logixlysia/pull/555) — squash-merged 2026-10-30 as `6a63c83` |
| [085](085-docs-and-contributing-accuracy.md) | Docs: the Pino, request-id and preview-link claims, threshold and `maxFiles` rules, contributing commands and changeset rule | P3 | S | — | DONE — [PR #556](https://github.com/PunGrumpy/logixlysia/pull/556) — squash-merged 2026-10-30 as `1c197d7` |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

**Review record (2026-10-30).** Nine Sonnet executors ran in parallel, one isolated worktree each, every branch from `e27dd76`. One executor (077) stopped on a STOP condition, an existing test outside its scope that asserted a query string in the transport URL; the reviewer chose to keep that test with `logQueryParams: true` and add a stripped-URL sibling. The reviewer read every diff hunk against its plan and re-ran lint, typecheck and the full suite in each worktree (and the build plus the API snapshot for 080), then handed the nine diffs, plans and worktrees to one Gemini 3.8 Flash reviewer on Antigravity in two batches. It approved all nine (scores 9 or 10) with three nits, all taken: a `calls: undefined` key now counts as one call (082), the error-body reader is cancelled in a `finally` (079), and OTLP `flags` are emitted only with a valid `traceId` (080). Each fix was proved by a test that failed first. Twelve new tests were checked to fail against the unfixed source. CI was green on every PR for lint, typecheck, tests, CodeQL, Socket, dependency review, the playground smoke and the playground recording; `code/snyk` showed the account's "Code test limit reached" quota on every PR, as in the earlier passes, and CodeRabbit ran out of its free quota after the first two PRs. One transient failure in 079's suite (one timer-margin test, while another worktree built and tested on the same machine) was green on two reruns. All nine were squash-merged on 2026-10-30 with the maintainer's standing admin bypass, in the order 552, 553, 558, 555, 554, 556, 557, 559, 560, without per-PR rebase cycles because the plans touch disjoint files. The combined `origin/main` at `ffd2a30`: lint, typecheck and build exit 0, 797 tests pass. The changesets bot opened "Version Packages" (#561) for the maintainer. Commits are unsigned (`-c commit.gpgsign=false`), as in the earlier passes.

### Deferred findings (vetted, not planned this round)

Each was confirmed by the advisor; the verdict says why it waits.

- **Loss is never quantified.** Queue-full drops are reported only as an aggregate after a stalled send finishes and only on the adapter's own `onError`; `drainUntil` keeps the first failure only (5 failed batches produced one rejection and no count); a non-retryable 4xx drops the batch with no count; `log()` after `close()` and the 1024-entry `pendingTransportWork` eviction are silent; the desertant queue-full report fires once per record. Together with the seven drifted copies of "report to `onError` or `console.error`" (six `createErrorReporter` instances plus `createQueueReporter`, `shutdown.ts`, `rotation-manager.ts`, `file-sink.ts`, with differing throttles and hook guards, and one latent hang when a direct `FileSink` hook throws) this is one design: an `onDropped({ reason, count, sink })` sibling to `onError`, one reporter factory, and a `stats()` on adapters. Effort M. Next pass, as one plan with a written API.
- **The adapter queue default is 640 entries, counted not sized.** Measured 9–45% of a few seconds of traffic shed after one throttled response at 1000–3000 req/s; `ERROR` entries drop on the same terms as `DEBUG`; no byte cap. A defaults decision for the maintainer; document the ceiling either way.
- **`close()` cannot abort pending retries and there is no total retry budget** (worst case about 75 s per batch from the constants). Needs a `closeTimeoutMs` design; pairs with 079.
- **File sink coalesces only within one microtask** (`file-sink.ts:72-88`): one `handle.write` per request under HTTP traffic, measured 110× slower than same-tick writes (1783 ms vs 16 ms for 50k lines), and the backlog is unbounded (329 MB heap in 3 s of overload). Effort M, MED risk on the "write resolved means on disk" contract. The ceiling is 28–55k lines/s, above most Elysia apps; revisit with a bench on an idle machine.
- **Compression reads the whole rotated file into memory inside the write chain** (`rotation-manager.ts:296-299`; +276 MB RSS and a 1247 ms stall for a 268 MB file); the `.gz` is written non-atomically. Streaming gzip off the chain after the rename, effort M.
- **ClickHouse inserts once per 20-entry batch with no `async_insert`.** LOW confidence without a running ClickHouse; investigate before planning.
- **`useAsyncLocalStorage` without the wrap leaks a finished request's logger into the caller's frame** on nested `app.handle()` with `aot: false` (reproduced; the wrapped path is clean; a top-level `await app.handle` variant segfaulted Bun 1.3.14). Either document that the option needs the wrapped path or give the unwrapped path a re-entrant scope. Effort M, MED risk.
- **`wrapWs` lines are labelled `GET`, not `WS`**: Bun normalises an unknown `Request` method to `GET`, and `features/websocket.mdx:41` promises `WS`; the upgrade line logs 200 instead of 101. A `Request` subclass overriding the `method` getter is the cheapest fix but needs a prototype; a plain request-like object changes `RequestInfo`. Decide, then plan.
- **`pendingTransportWork` is shared across plugin instances and evicts silently at 1024** (`output/index.ts:16-42`). Per-instance set plus a report; S once the loss-reporting design exists.
- **`redactRequest` runs once per record and allocates a `Request` whenever a header is masked** (10 µs clean, 29 µs with cookie and authorization). A `WeakMap` memo per request; S, low impact.
- **Six config sub-types are exported from `interfaces.ts` but not from the package root** (`FormattingConfig`, `OutputConfig`, `PinoConfig`, `PrettyPrintConfig`, `RedactionConfig`, `RequestTrackingConfig`), no docs mention them, and no test gates type exports against `dist/index.d.ts`. S; bundle with the next API pass.
- **Five internals exported from the root** (`createPluginLogger`, `createWsHandlerWrapper`, `resolveSampling`, `getOrCreateRequestId`, `resolveRequestIdConfig`) are documented as unstable yet pinned by the API snapshot. Document each or move them under a subpath at the next major.
- **`src/index.ts` (818 lines) mixes pure helpers with the plugin closure** (`resolveHandledStatus`, the stream wrappers, `readableResponseHeaders`, about 180 lines, reachable only through `app.handle()`). Pure move to `src/lifecycle/*.ts` with direct tests; M.
- **49 fixed `sleep()` waits in tests** (4 files use `waitFor`); no flake observed; margins of 5–70 ms. Convert when one flakes.
- **Adding adapter #10 touches about eleven hand-listed places** (bunup entries, exports map, two nav files, the overview table, three "nine adapters" strings, the skill file) with no checklist and no parity test. S for the checklist, M for the test.
- **Playground drift**: `apps/elysia` demonstrates none of `useLogger`, `requestId`, sampling, enrichers, transports or `HttpError`; the integration suite copies its routes by hand. S–M.
- **`wrapWs` hook sockets are typed as `WebSocketLike` without `send`**, so the docs and the playground double-cast. Belongs on the `next` line, where WS types change.
- **Node floors differ** (`>=22` in the package, `>=24` at the root, no stated reason); `pino-pretty` is imported eagerly even when pretty print is off. S, cosmetic.
- **Coverage leftovers** worth one test each: `verySlowThreshold` validation error, the `pendingTransportWork` eviction, a retention delete failure, the `onStart` banner without a `server`, the flatten fallbacks in `shared.ts:593-607`.

### Direction (options for the maintainer, not built)

- **A handler log line replaces the access line, so the request's real status, duration and late-merged context are lost** (`src/index.ts:365-366, 536-537`; three docs pages warn about it separately). The reference model emits one event per request always, with handler calls folded into it. Changing the default doubles line counts for users who rely on replacement, so it belongs on the `next` (Elysia 2) line as the new default, with `context.logs` collecting handler messages on the access line as the wide-event form. Recommended: decide the default for the next major now; do not add an opt-in flag on 6.x.
- **Path include/exclude for the access log and a tail `keep` predicate** (`features/filtering.mdx:28` says path filtering is not available; `LogFilter` is `{ level }`; `TailSamplingConfig` is a closed struct; the glob compiler exists). Needs a written precedence table first: exclude over include, errors never hidden, whether excluded routes run enrichers, and the fact that `tail` is inert without head rates today. Plan 083's star limit applies to these globs too.
- **Log outside a request through the full pipeline** (`useLogger()` is a no-op outside one; the FAQ sends jobs to `store.pino`, which bypasses transports, the file sink and value-pattern redaction; issues #172 and #203). A `plugin.logger.scope(label, fields)` with a fresh synthetic key per scope, as `wrapWs` does, and a `fork(label, fn)` that writes one line with duration and outcome when `fn` settles. M to L.
- **Capture transport for user tests**: 26 test files hand-roll one; a docs snippet of a five-line capture transport serves users without a permanent `logixlysia/testing` subpath.
- **Not worth adopting from the reference** (unchanged): hash-chained audit logs, browser logging, a CLI score, error catalogs, manual wide-event emit, an fs adapter, mutation testing, a docker e2e sandbox, and a header allowlist (the plugin never serializes request headers; only the IP headers are read).

### Findings considered and rejected

- **Adapter duplication** (`toISOString()` in five files, the endpoint pattern in seven, a re-exported type in nine): wrapping one-line calls adds indirection for no gain. Not worth doing.
- **Widening `isSensitiveKey` for `code`, `state`, `key`, `auth`, `otp`**: `code` and `state` are ordinary field names on error payloads and app data; false positives outweigh the gain. Plan 077 closes the transport leak at the source instead.
- **A top-level `__proto__` key is dropped by `flattenMeta`**: trivial, by design.
- **Fetch errors echoing userinfo credentials**: checked, they do not.
- **`store.beforeTime` race**: documented in `api-reference.mdx`.

### Not audited this run

`packages/bench`, `packages/video`, the `next` branch, `.github/workflows/*` (the agent token cannot push workflow files), the Datadog, Loki, PostHog, Axiom, ClickHouse and Better Stack wire formats beyond a read against their documented shapes, and the desertant walker internals.

## October 2026 third pass (070–076): source review after #538 and #540

Generated by the improve skill on 2026-10-30 from a full read-only audit of this repository at commit `5115bea` (`origin/main` after #540). Two source-review fix PRs had just landed (#538, #540), so the audit asked where the next ones were hiding. Four read-only auditors (three Sonnet, one Opus, all at high effort) covered correctness and security, tests and architecture, performance, dependencies, DX and docs, and direction. `apps/docs` was excluded because the docs redesign (#542) was in flight in another session. The advisor re-read every cited range against the code at `5115bea`, dropped what did not hold, and selected seven plans by leverage with the poteto-mode principles as the tie-breakers: every plan is S or M, deletes or narrows code where it can, and ends in a check a reviewer can re-run. Baseline at `5115bea` with the locked install: lint, typecheck and build exit 0, 723 tests pass.

The maintainer asked for the series to run end to end (`/improve`, then `/full-send`, then `/babysit-pr`), with poteto as a co-decider and Antigravity (Gemini 3.8 Flash) as the non-Claude reviewer in place of GPT. Plans are partitioned by file ownership and ran in parallel, one executor (Sonnet) per plan in its own worktree, every branch cut from `5115bea`.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [070](070-preset-merge-and-flush-timeout-ceiling.md) | Config: a `preset` value survives a `config` key set to `undefined` (bug: `autoRedact: cond ? true : undefined` under `prod` turned redaction off), four dead preset merges deleted, `flushTimeoutMs` gets the 2^31-1 timer ceiling plan 065 gave adapter `timeout` | P1 | S | — | DONE — [PR #543](https://github.com/PunGrumpy/logixlysia/pull/543) — squash-merged 2026-10-30 as `ae5a345`; 729 tests |
| [071](071-with-redaction-close.md) | Desertant: `withRedaction` forwards `close` (drain, close the wrapped transport, drop later records); before, `flushLogixlysia(options, { close: true })` never reached a wrapped transport | P1 | S | — | DONE — [PR #544](https://github.com/PunGrumpy/logixlysia/pull/544) — squash-merged 2026-10-30 as `6a242bc`; 726 tests |
| [072](072-unref-retry-backoff-timer.md) | Adapters: the retry backoff timer is `unref`'d, so a pending retry (up to 30 s under `Retry-After`) no longer keeps the process alive; measured 60.2 s to exit before, 0.06 s after | P2 | S | — | DONE — [PR #545](https://github.com/PunGrumpy/logixlysia/pull/545) — squash-merged 2026-10-30 as `c67433f`; 724 tests |
| [073](073-redaction-proto-key-and-api-key-family.md) | Redaction: redacted copies and `mergeContext` keep an own `__proto__` key as a key instead of re-parenting the copy; `isSensitiveKey` masks `<api\|access\|private\|signing>-key` endings and `authorization`/`jwt` parts (`x-goog-api-key`, `stripeApiKey`, `accessKey` leaked before) | P1 | S | — | DONE — [PR #546](https://github.com/PunGrumpy/logixlysia/pull/546) — squash-merged 2026-10-30 as `6d15192`; 730 tests; one accepted deviation: a one-line expectation in `create-logger.test.ts` (outside the plan's file list) moved from `%5BREDACTED%5D` to `jwt=redacted` because `jwt` is now masked by key name |
| [074](074-file-sink-path-key-and-rotation-failure.md) | File sink: one sink per `path.resolve(logFilePath)` (relative and absolute spellings shared a file but not a handle); after a failed size rotation the sink waits for another `maxSize` of writes instead of retrying and reporting on every batch (5 `onError` calls became 1 in the repro) | P2 | S | — | DONE — [PR #547](https://github.com/PunGrumpy/logixlysia/pull/547) — squash-merged 2026-10-30 as `79cba59`; 726 tests |
| [075](075-precomputed-log-parts-required.md) | Logger: `precomputed` log parts become required in the file, transport and console sinks; three drifted URL and duration fallbacks production never ran are deleted; a malformed URL renders the same sanitized path everywhere | P2 | M | — | DONE — [PR #548](https://github.com/PunGrumpy/logixlysia/pull/548) — squash-merged 2026-10-30 as `8cbb7dc`; 724 tests; the executor also dropped the unused `store`/`request` parameters of two internal helpers (in scope, accepted) |
| [076](076-coverage-gate-api-snapshot-and-hook-path-tests.md) | Gates and tests: coverage floor 0.51/0.48 → 0.80/0.70 (actual 98%); the API-snapshot test fails in CI without `dist/` and skips visibly otherwise instead of passing with zero assertions; 14 behaviour tests for hook-path status resolution (`aot: false`) and the four `store.logger` levels; AGENTS.md says to build first | P2 | S | — | DONE — [PR #549](https://github.com/PunGrumpy/logixlysia/pull/549) — squash-merged 2026-10-30 as `f288ffc`; 737 tests; no changeset by design (tests and tooling only) |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

**Review record (2026-10-30).** Seven Sonnet executors ran in parallel, one isolated worktree each, every branch from `5115bea`. The reviewer read every diff hunk against its plan and re-ran lint, typecheck and the full suite in each worktree (and the build for 075 and 076), then handed all seven diffs, plans and worktrees to one Gemini 3.8 Flash reviewer on Antigravity, which read each plan, diff and the surrounding source and approved all seven with no findings (one round, no GPT model was available). Nine new tests were checked to fail against the unfixed source (070's merge and ceiling, 072's exit time, 073's three `__proto__` tests, 074's flood count). CI was green on every PR for lint, typecheck, tests, CodeQL, Socket, GitGuardian and the playground smoke. CodeRabbit reviewed #543 only; the other six hit its free OSS review quota and were merged without it, as the babysit rule for advisory bots allows. All seven were squash-merged on 2026-10-30 with the maintainer's standing admin bypass, in the order 544, 545, 546, 547, 548, 549, 543. The combined `origin/main` at `ae5a345`: lint, typecheck and build exit 0, 758 tests pass. Commits are unsigned (`-c commit.gpgsign=false`), as in the earlier passes.

### Deferred findings (vetted, not planned this round)

Each was confirmed by the advisor; the verdict says why it waits.

- **Transports receive the full request URL with its query string regardless of `logQueryParams`** (`src/output/index.ts:63-66`; `logQueryParams` only governs the console and file path token). OAuth codes and signed-URL tokens reach Datadog, Axiom and the rest unless `autoRedact` masks them. Changing the shipped payload is a product decision: either strip `search` unless `logQueryParams` is true (minor bump) or document the gap next to `logQueryParams`. Maintainer's call.
- **`redactRequest` costs about 43 µs per record on nine typical headers, uncached** (`src/logger/emit.ts:155-158`, `src/utils/redact.ts:167-271`): about 20% of a core at 5k req/s under `prod`, and paid again for every custom log on the same request. Plan candidate: a `WeakMap` cache per `Request` plus a precomputed extra-key set. Needs the bench on an idle machine to report a number.
- **Compression and retention run inside the file sink's write chain and read the whole archive into memory** (`src/output/file-sink.ts:115,167`, `src/output/rotation-manager.ts:76-77`). Effort M, risk MED: streaming gzip off the chain changes the error and ordering paths. Design pass together with the `latestOptions`/`flush` backlog item.
- **File sink coalesces only within one microtask and its backlog is unbounded** (`file-sink.ts:83-86`). Effort S to M; must keep the "write resolved means on disk" contract.
- **Adapter queue default capacity is 640 entries** (`src/adapters/shared.ts:333-336`), so one retry cycle at a few thousand req/s drops most of a second's logs. Raising or time-basing the cap is a defaults decision; document the ceiling either way.
- **Inline sourcemaps with `sourcesContent` are about 85% of the published JS** (`bunup.config.ts:52`; 311 kB `index.js` for 44 kB of code). `sourcemap: 'linked'` or none is the maintainer's preference.
- **Error-body read before truncation** (`shared.ts:217-223`, 200 chars kept after `response.text()`). Bounded by the 5 s timeout; not worth a plan alone.
- **Pending retries are not aborted on `close()`** and there is no total retry budget. Follow-ups to 072, each a separate decision.
- **Five copies of "report to `onError` or `console.error`"** (`utils/report.ts`, `adapters/shared.ts` `createQueueReporter`, `output/shutdown.ts`, `output/rotation-manager.ts`, `output/file-sink.ts`) with drifted throttling and hook-safety. Effort M. Worth one consolidation plan.
- **`src/index.ts` (818 lines, the churn leader) mixes pure helpers with the plugin closure**: `resolveHandledStatus`, the stream wrappers and `readableResponseHeaders` could move to `src/request/*.ts` with direct tests. Pure move, effort M. Does not reopen the `RequestRecord` state-machine verdict.
- **Type-export lists live in three places** (`src/types/*`, `src/interfaces.ts`, `src/index.ts:758-800`); six config types are exported from `interfaces.ts` but not from the package root; four tests import `HttpError` from the types barrel; five value exports have no consumer outside their file. Decide the public set, then `export type * from './interfaces'`.
- **Six helper exports (`resolveOptions`, `createPluginLogger`, `createWsHandlerWrapper`, `resolveSampling`, `getOrCreateRequestId`, `resolveRequestIdConfig`) are public API without docs.** Decide per export: document or mark `@internal` at the next major.
- **`useAsyncLocalStorage` with an unwrapped request is never exercised end to end** (`src/index.ts:472` uncovered). The probe crashed Bun 1.3.14 (a Bun segfault), so the leak is plausible, not shown. Retry on a newer Bun.
- **`pendingTransportWork` is a module-level set shared by every plugin instance, with an untested eviction at 1024** (`src/output/index.ts:16-32`). Pin the behaviour either way.
- **Thin real-timer margins** in `adapters/shared.test.ts` (10 ms over a 5 ms timer), `plugin/concurrent-timing.test.ts` (`< 100 ms` upper bound) and the websocket tests. Not flaky today; `waitFor` or fake timers when they are.
- **Node is never run in CI** (`engines.node >=22` in the package, `>=24` at the root; no Node matrix; the "Node adapter" test runs inside Bun). A Node job needs a workflow file, which the agent token cannot push (`workflow` scope). Maintainer's PR.
- **`validate.yml` shares one `.turbo` cache key across lint, typecheck and test**, and lint writes nothing to it, so the saved cache is probably the empty one. Same workflow-scope constraint.
- **`.github/CONTRIBUTING.md` points at root `bun test` and `bun dev`**, which skip turbo and start every persistent task including Remotion Studio; no Bun pin or Node floor mentioned. Small docs fix, bundled with the next docs pass.
- **Elysia peer floor `^1.4.30` is the dev pin, not a tested minimum.** Find the lowest passing 1.4.x before widening.
- **TypeScript 7.0.2 and Ultracite 8.1.0 are out.** Spike TS 7 on a branch (`dts` emit and the snippet checker); take Ultracite, oxlint and oxfmt as ordinary minors.
- **The playground uses `@elysiajs/swagger`, unmaintained since 2025-06.** Swap to `@elysiajs/openapi` when the playground is next touched.

### Direction (options for the maintainer, not built)

- **Log outside a request through the full pipeline.** Every `Logger` method takes a `Request`; `useLogger()` is a no-op outside one; the FAQ sends jobs to `store.pino`, which bypasses transports, the file sink and value-pattern redaction (issues #172, #203). A spike would design `plugin.logger.scope(fields)` / `runWithLogger(fields, fn)` over `emit()` with a synthetic context key, as `wrapWs` does.
- **Path include/exclude and a tail `keep` predicate.** `features/filtering.mdx:28` says path filtering is "not currently available"; `sampling/glob.ts` already compiles path globs. Decide ordering against tail rescue and whether excluded routes skip enrichers.
- **First-class trace correlation.** `injectTraceContext` is hand-wired in `onRequest` while the enricher API exists for exactly that, and OTLP records carry no native `traceId`/`spanId` (`adapters/otlp-core.ts:64-69`), so the "logs for this trace" view the OTLP and HyperDX pages promise likely stays empty. Ship `otelEnricher()` and map the ids into OTLP's fields; check Loki and Datadog mappings.
- **A typed per-connection WebSocket logger.** `features/websocket.mdx:37` calls it planned; the playground double-casts. Belongs on the `next` line, where WS types change.
- **AI metrics that add up.** `src/ai.ts` overwrites `{ ai }` through a shallow merge, so a route with several model calls logs only the last call's tokens; `AIMetrics.calls` implies totals. Decide sum versus list and accept the handler's `log`.

### Findings considered and rejected

- **`src/desertant.ts:190` `clone[key] = values[index]` as a `__proto__` hazard**: the keys come from `Object.getOwnPropertyNames` of an `Error`, not from parsed request data. Not reachable; dropped from plan 071.
- **Free-text `Bearer <lowercase>` tokens pass `looksLikeCredential`**: widening the heuristic masks ordinary words after "bearer". Keep; `redactKeys` and the key rule cover headers.
- **U+202E and U+2028 survive `sanitizeLogText`**: low impact on a terminal and file line; keep.
- **`onStart` without a `server` (the `PORT`/`HOST` fallback) is uncovered**: needs `listen()` to reach; not worth a test.
- **Items already fixed at `5115bea` that an auditor re-flagged** (`wrapWs` close handling, gzip failure aborting retention, `timestamp.translateTime`, `slowThreshold`/`maxFiles` validation, `redirect: 'error'`, endpoint validation): verified fixed, not reopened.
- **Secrets**: none in the tree; the `sk_live_do_not_leak` string is a test fixture.

### Not audited this run

`apps/docs/**` (the redesign in #542 owned it during the audit; only its MDX content was read for direction), `.agents/**`, `skills/**`, `CHANGELOG.md`, the `next` branch, and the library under a real Node process.

---

## October 2026 second pass (064–069): comment audit, round two

Generated by the improve skill on 2026-10-24 from a second comment-only audit of this repository at commit `7dea942` (`origin/main` after the 056–063 series merged as PRs #514–#521, the set-cookie fix #523 and two Version Packages commits). Six read-only Comment Sicko workers (pstack `/swarm` + `/no-comments`, Sonnet at high effort) swept the pruned tree in the same six slices as the first pass, with the first pass's rejected findings handed to them as settled. The advisor re-read every flagged range against the code at `7dea942`, rejected the calls that did not hold, and verified each platform claim against `node_modules` or a live repro (Node 24 and Bun 1.3.14 timers, pino-pretty's constants, evlog's middleware). Baseline at `7dea942` with the locked install: lint, typecheck and build exit 0, 710 tests pass.

The maintainer asked for all plans to be executed, each on its own branch with its own PR. Plans are partitioned by file ownership, so they run in parallel and their PRs merge in any order: no file is edited by two plans.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [065](065-adapter-timeout-ceiling-and-docs.md) | Adapters: cap `timeout` at 2^31-1 (bug: values up to 2^32-1 passed validation and aborted every request on Node), correct the Datadog doc, name the default batch size in the Sentry test | P1 | S | — | DONE — [PR #526](https://github.com/PunGrumpy/logixlysia/pull/526) — squash-merged 2026-10-24 as `32fb541`, reviewed 2026-10-24; one review follow-up landed before the merge (the Datadog doc also names the `ddtags`, `hostname` and `http` overwrites); one plan slip: a `grep -c` done check counted lines, not matches (both `2_147_483_647` values sit on one line) |
| [064](064-prune-plugin-core-second-pass.md) | Plugin core: delete 31 comment lines, derive the format-token regex from one list (the old NOTE becomes a `tsc` error), name two conditions, correct three docs, skip the response-header merge for request-only enrichers | P2 | M | — | DONE — [PR #528](https://github.com/PunGrumpy/logixlysia/pull/528) — squash-merged 2026-10-24 as `c159bc5`, reviewed 2026-10-24; the bogus-token typecheck failed as intended (TS2741), 710 tests |
| [066](066-types-utils-docs-and-redaction-tests.md) | Types and utils: delete 17 comment lines, correct six docs (request-id validation, `redactRequest`, `URL_SAFE_REDACT`, `LogFields`, `elapsedMs`), one JSON level record, `looksLikeCredential`, three tests that replace comments | P2 | M | — | DONE — [PR #529](https://github.com/PunGrumpy/logixlysia/pull/529) — squash-merged 2026-10-24 as `3df3990`, reviewed 2026-10-24; 713 tests; the pass-order mutation check failed as intended; one done-criterion grep for `ancestors` also matches prose in the `stringifyForLog` doc (plan slip) |
| [067](067-output-comments-and-rotation-reporting.md) | Output: delete 33 comment lines, correct the birthtime doc, report a compression failure once, free the transport-error test from test order | P2 | S | — | DONE — [PR #527](https://github.com/PunGrumpy/logixlysia/pull/527) — squash-merged 2026-10-24 as `362e171`, reviewed 2026-10-24; 12 insertions, 51 deletions, 710 tests |
| [068](068-prune-desertant-enricher-second-pass.md) | Desertant and enrichers: delete 10 comment lines, move the loader's no-retry rule into the public doc, rename `memoizeRedactor` | P3 | S | — | DONE — [PR #525](https://github.com/PunGrumpy/logixlysia/pull/525) — squash-merged 2026-10-24 as `d316f86`, reviewed 2026-10-24; diff matches the plan byte for byte; one review follow-up landed before the merge: a loader that throws synchronously escaped `loadRedactorOnce`'s cache and was retried, contradicting the new doc, so `resolveRedactor` now turns the throw into a rejection (test added, 711 tests) |
| [069](069-prune-tooling-docs-site-second-pass.md) | Bench, video, docs site, playground: delete 26 comment lines, a true evlog dispatch floor, named hand-off windows, `delayMs`, `VERSION_SOURCE`, two corrected notes | P3 | S | — | DONE — [PR #530](https://github.com/PunGrumpy/logixlysia/pull/530) — squash-merged 2026-10-24 as `ce43d2a`, reviewed 2026-10-24; one documented deviation accepted (a `[data-delay]` selector the plan missed had to follow the rename); the full bench timed out under load from five parallel executors and passes on an idle machine on both base and branch; the plan's `delay:` count was 9, not 8 |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

**Review record (2026-10-24).** Six executors (Sonnet) ran in parallel, one isolated worktree each, every branch created from `7dea942`. The reviewer re-read every diff hunk against its plan, re-ran lint, typecheck, the full test suite and the build on every branch (710 tests on five branches, 713 on 066, which adds three), and ran the docs build and the full bench for 069. Two plan-side slips were found and recorded in the rows above (`grep -c` counting lines rather than matches; a `delay:` count of 8 that was 9). One executor deviation was accepted on merit (069's `[data-delay]` selector). No executor touched a file outside its scope, no commit carries an attribution trailer, and no lint suppression was added. CI on all six PRs is green for lint, typecheck and tests; the only red status is Snyk's "Code test limit reached", an account quota error. CodeRabbit left two comments, both acted on before merging (the synchronous-throw cache miss on 068 and the Datadog overwrite list on 065). All six were squash-merged by the maintainer's request on 2026-10-24 with the admin bypass, in the order 527, 528, 529, 530, 525, 526. Commits are unsigned (`-c commit.gpgsign=false`); the executing session could not reach the repo's 1Password signer, as in the first pass. Plan files 056–069 and this index are committed by a `docs(plans)` PR, following #443.

### What gets deleted, what gets encoded, what gets refactored

The maintainer asked which of the comment-papered workarounds are best solved by refactoring and which can be deleted outright. The split, after vetting:

- **Straight delete (122 lines in 45 ranges across 29 files, each listed in its plan's Appendix B and applied by a script that refuses on drift).** Restatements of the next line or a name, narration of perf choices, duplicates of a nearby public doc, bug history ("Pre-fix", "Bun <=1.2.x"), test narration whose title and assertions already say it, and two docs on non-exported test helpers. Three of these reverse keeps from the first pass on a second read under the same rule: the `walker.error` doc in `desertant.ts`, the `exitRequestScope` doc (a test pins it), and the IPv6 regex doc (tests pin it).
- **Delete by encoding the comment as a name, a type or a test (the comment goes in the same commit as the code that replaces it).** The format-token NOTE becomes `Record<FormatToken, string>` derived from one list (064). Two boolean conditions get names (064). The `memoizeRedactor` rationale moves into the public `NeuralRedactorSource` doc and the helper is renamed (068). Two parallel stacks become one record (066). The credential heuristic gets a name where it lives (066). Three behaviours get tests instead of comments: URL passwords before the email pass, a redacted Error is always fresh, a `toJSON` returning itself (066). The transport-error test controls the clock instead of warning about order (067). `DEFAULT_MAX_BATCH_SIZE` is exported so a test can name it (065). Video hand-off windows, the replay `delayMs`, and `VERSION_SOURCE` get names (069).
- **Refactor, because the comment papered over a shape worth changing.** `compressFile` reports and rethrows so its one caller needs a comment-only catch: it now reports and returns (067). The bench's evlog "floor" was not a floor: evlog's `exclude` gives it one (069). The response-header merge ran for request-only enrichers while its doc said otherwise: one guard makes the doc true (064).
- **Fix, because the comment is false.** The adapter `timeout` ceiling (065, a real bug behind a true comment), the Datadog attributes doc (065), the request-id validation docs (066), `redactRequest` (066), `URL_SAFE_REDACT` (066), `LogFields` (066), `elapsedMs`'s `BigInt(0)` (066), `resolveOpenedAt`'s "never wrong by more than the process lifetime" (067), the request-id "written now, not when the line is written" (064), pino-pretty's `standard` pattern (064), `home.css` "only on the homepage" (069), the `useLogger` alias rule (069).

### Refactor backlog (comments that stay until the shape changes)

Each of these is a real reshape in hot or concurrent code. The comments they would remove are accurate today, so they stay. Verdicts on whether the reshape earns a plan:

- **`RequestRecord` as an explicit state machine** (`src/index.ts`; would retire the `closeRequest`, `finishRequest`, `settleStream` docs and the comment at 628-630). Worth a plan: the docs exist only to explain transitions. Effort M, risk MED (plans 027 and 056 both touched this code). Do it after the 064–069 PRs land.
- **`EmitInput` carries `durationMs` so the replay path needs no `ZERO_STORE`** (`src/logger/index.ts:178-179`, `emit.ts`). Worth a small plan with 064's `finishRequest` work as context. Effort M, risk MED, confidence LOW until `logToTransports` and `logToFile` are checked for `store` reads.
- **`StoreData.beforeTime: bigint | undefined`** instead of the `0n` sentinel (`src/types/core.ts`, `utils/duration.ts`, three write sites). Worth a plan only together with the `EmitInput` change above; Elysia's `.state('beforeTime', 0n)` may need an initial value.
- **`peekContext` removal** (`src/context/request-context.ts`, `emit.ts`, `wrap-ws.ts`, three tests). Not worth it: `getContext` clones, and the emit path would copy twice per log line. The six-line warning doc is the honest marker of a deliberate hot-path choice. Keep.
- **`runExclusive` for the keyed mutex** (`src/output/keyed-mutex.ts`, one caller in `rotation-manager.ts`). Worth a small plan: the "release function the caller MUST call exactly once" contract becomes a `try/finally` inside the mutex. Effort S, risk LOW (the race-condition tests cover it).
- **Threading the redaction depth** instead of the module-level `let depth` (`src/utils/redact.ts:313`). Worth a small plan: `redact` is synchronous so the counter is correct, but module-level mutable state is the smell the comment admits. Effort S, risk LOW (pure function, well tested).
- **`FileSinkImpl.latestOptions`** (last writer wins across callers of one path) and **`FileSinkImpl.flush`'s one-tick yield** (`src/output/file-sink.ts`). Worth one design pass together, not a comment fix. Effort M, risk MED.
- **`wrapAsyncStream`'s double cleanup** (`src/index.ts:184`). Not worth it: the one-loop shape loses `throw()` forwarding, and the comment is accurate. Keep.
- **Collapsing desertant's `walker` object** and **the two `@ts-expect-error` lines in `src/index.ts`**: settled in the first pass (the shapes are what lint and Elysia's types allow). Keep.

### Findings considered and rejected

- **`utils/redact.ts:1` (email regex bounds, "RFC 5321 / 1035-ish")**: RFC-sourced limits are a protocol keep; a reader of `{1,64}`, `{1,253}` and `{2,63}` needs the source.
- **`types/config.ts:13-20` (`Transport.flush`, "writes durably")**: judged correct in the first pass's review record; "durably" there means the write completes before `log()` resolves. Not reopened.
- **`src/index.ts` `closeRequest`, `finishRequest`, `settleStream` docs and the 628-630 comment**: accurate state-transition docs; see the backlog.
- **`logger/handle-http-error.ts:38-40` is deleted, its twin `finishRequest` doc kept**: the two said the same rule; the routing decision in `index.ts` is the rule's home.
- **`src/output/index.ts:90` (`runTransportLifecycle` yield)**: the first pass's mutation check found no test pinning it, so the comment stays; re-flagged by a worker, not reopened.
- **`src/utils/json.ts:54` (`function`, not arrow, for the replacer's `this`)**: a language fact. Keep.
- **`packages/video/src/scenes/act1-scatter.tsx:19` (units of the word table) and `promo.tsx:9-12` (scene boundaries)**: a units note and a cross-scene invariant ("each wipe finishes exactly on its boundary"); renames to carry units were rejected in the first pass. Keep.
- **`apps/docs/components/home/demo.astro:2-5`** (the demo mirrors real output, with the two source files to track) and **`features.astro:2`** (demo data stays inline, the maintainer's stated preference): maintenance pointers, not restatements. Keep.
- **`apps/docs/scripts/typecheck-snippets.ts:223-224`** (every fence is tracked so a nested ` ```ts ` is not an opener): no test pins it; the comment is the only guard. Keep.
- **`__tests__/_helpers/wait-for.ts:4-7`**: a doc on an exported helper stating that it resolves on timeout rather than throwing. Keep.
- **Vendor claims no SDK can verify** (Axiom `xaat-` prefix and org IDs, Better Stack hosts, PostHog `phc_` prefix and hosts, Datadog sites, Grafana Cloud usernames, Loki labels): kept as unverified vendor facts; the adapters use `fetch`, so there is nothing in `node_modules` to check against.
- **`posthog.ts:41-44` `eventName` doc ("Name of the captured event.")**: only the `@default` carries information, but the lines cannot be split from the `@default` by range deletion; not worth a hand edit.
- **`features.astro:730-731`** (WCAG 2.2.2 and a "bounded" three-round animation of about 18 s): the comment is a standards note; whether the animation satisfies the criterion is a code question for the maintainer, outside a comment audit.

### Not audited this run

`apps/docs/content/**` (MDX prose and its code samples), `.agents/**` and `skills/**` (vendored skill docs), `CHANGELOG.md` files, markdown under `.github/`, and `packages/logixlysia/__tests__/api/__snapshots__/` (generated).

### Delivery workflow

Unchanged: one branch `improve/<nnn>-<slug>` and one PR per plan, atomic Conventional Commits with no `Co-Authored-By` trailer, PR bodies following `.github/pull_request_template.md` without a "Generated with" line, and labels matching the touched areas. Branches start from `7dea942` (`origin/main`), not from a local `main` that may lag. Commits are unsigned (`-c commit.gpgsign=false`) because the executing session cannot reach the repo's 1Password signer; squash merges land signed by GitHub.

---

## October 2026 series (056–063): comment audit

**Reconciled 2026-10-24.** All eight PRs (#514–#521) are merged on `main`; CI on `main` is green; at `7dea942` with the locked install, lint, typecheck and build exit 0 and 710 tests pass. One note for the maintainer: the main checkout's `node_modules` held Elysia `2.0.0-beta.19` while `bun.lock` pins `1.4.30`, which made `bun test` fail locally (150 failures) and `tsc` report implicit `any`s; a `bun install --frozen-lockfile` in that checkout restores the locked tree. The plan files of this series were never committed; a `docs(plans)` PR records them together with the second pass, following the precedent of #443.

Generated by the improve skill on 2026-10-23 from a comment-only audit of this repository at commit `b2a8244`. Seven read-only Comment Sicko workers (pstack `/swarm` + `/no-comments`) swept every slice: the library source, its tests, the docs site, the playground, the promo video, the benchmarks, root configs and CI workflows (`apps/docs/content/**` excluded). The advisor re-read every flagged comment against the code, rejected the calls that did not hold, and verified each dependency claim against the locked Elysia 1.4.30 install. Numbers 034–055 were used by a later series whose plan files are not in this checkout (branches `improve/047-…` to `improve/055-…`).

The maintainer asked for all plans to be executed, each on its own branch with its own PR. Plans are partitioned by file ownership, so they run in parallel and their PRs merge in any order: no file is edited by two plans, except two documented splits (`src/index.ts` lines 270–295 belong to 056 and the rest to 058; `__tests__/enrichers/plugin.test.ts` lines 205–240 belong to 056 and its one `/* noop */` line to 061).

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [056](056-response-header-precedence.md) | Give response-phase enrichers the headers the client actually got (bug: `set.headers` won over a returned `Response`, the wire does the opposite) | P1 | S | — | DONE — [PR #514](https://github.com/PunGrumpy/logixlysia/pull/514) — reviewed 2026-10-23; the plan's expected count of 705 tests was an arithmetic slip (703 - 1 + 2 = 704) |
| [057](057-public-api-docs-and-otel-hook.md) | Ship `HttpError`'s docs (orphaned, never reached the `.d.ts`) and move `__resetForTesting` out of `logixlysia/otel` | P2 | S | — | DONE — [PR #515](https://github.com/PunGrumpy/logixlysia/pull/515) — reviewed 2026-10-23; the executor moved the constants above the doc rather than the doc onto the class (same result; `dist/index.d.ts` now carries the doc); API snapshot loses exactly `__resetForTesting` |
| [058](058-prune-plugin-core-comments.md) | Plugin core: delete 211 comment lines, correct 3, rename request-record fields, share the log gate, share the request-id header normaliser | P2 | M | — | DONE — [PR #516](https://github.com/PunGrumpy/logixlysia/pull/516) — reviewed 2026-10-23; two done-criteria greps were repo-wide by mistake: the remaining hits live in files 057 and 060 fix, and `isSuppressed`'s own body matches the gate grep |
| [059](059-prune-adapter-comments.md) | Adapters: delete 124 comment lines, one `tryParseUrl` via `URL.canParse`, no comment-only `catch`, true batching/OTLP docs | P2 | M | — | DONE — [PR #517](https://github.com/PunGrumpy/logixlysia/pull/517) — reviewed 2026-10-23; mutation check passed (removing the queue's first yield fails `a send that throws synchronously ...`), so its comment went |
| [060](060-prune-utils-output-comments.md) | Utils, output, sampling: delete 191 comment lines, fix false docs ("durably", control chars, pino paths), `decodeOrRaw`, test helpers | P2 | M | — | DONE — [PR #518](https://github.com/PunGrumpy/logixlysia/pull/518) — reviewed 2026-10-23; mutation check found no test pinning the transport-lifecycle yield, so that comment stays; the `durably` grep also matches a correct transport-contract doc in `types/config.ts` (plan slip) |
| [061](061-prune-desertant-enricher-comments.md) | Desertant and enrichers: delete 55 comment lines, document what `withRedaction` leaves unredacted, derive the traceparent length | P2 | S | — | DONE — [PR #519](https://github.com/PunGrumpy/logixlysia/pull/519) — reviewed 2026-10-23 |
| [062](062-prune-tooling-playground-video-comments.md) | Tooling, bench, playground, video: delete 62 comment lines, correct two bench claims, two small reshapes each in playground and video | P3 | S | — | DONE — [PR #520](https://github.com/PunGrumpy/logixlysia/pull/520) — reviewed 2026-10-23 |
| [063](063-prune-docs-site-comments.md) | Docs site: delete 76 comment lines, correct 3, remove unused theme tokens and the `flush-code` rule | P3 | S | — | DONE — [PR #521](https://github.com/PunGrumpy/logixlysia/pull/521) — reviewed 2026-10-23; docs build forced past the turbo cache |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

**Review record (2026-10-23).** Each deletion commit was checked mechanically: re-applying its Appendix B spec to `b2a8244` and running the formatter reproduces the commit byte for byte. The reviewer re-ran lint, typecheck, the full test suite and a forced build on every branch, then merged all eight branches in sequence in a scratch worktree: no conflicts, and the combined tree passes lint, typecheck and 704 tests. The commits are unsigned. The repo signs through 1Password (`op-ssh-sign-wsl.exe`), which the executing session could not reach, so the executors committed with a per-command `-c commit.gpgsign=false`. Squash merges land signed by GitHub.

### What gets deleted and what gets refactored

- **Straight delete (744 lines in 405 ranges, each listed in its plan's Appendix B and applied by a script that refuses on drift):** comments that restate the next line or a symbol's name, section banners, narration of perf choices, history ("as before", "pre-lazy behavior", plan numbers that no longer exist), duplicated explanations, scene notes citing an undefined "reference", and 59 `/* noop */` markers in test callbacks (`no-empty-function` is off under `__tests__`). All deletions applied together pass lint, typecheck, build and the 703 tests at `b2a8244`.
- **Refactor, because the comment papers over the code's shape:** a duplicate URL parser with a false Node-version comment (059), comment-only `catch` blocks around `new URL`, `response.text()`, `decodeURIComponent` and font loading (059, 060, 062), an unreachable `catch` admitted by its comment (059), one log-level gate copied into four places (058), request-record fields that each needed a doc (058), a header validator re-implementing the middleware's fallback (058), a test hook in a public entry (057), a magic `55` (061), duplicated test helpers and magic test values (058, 060).
- **Fix, because the comment is false:** the header precedence bug (056), `HttpError`'s orphaned doc (057), `requestId.enabled` (057), a 404 example in `onAfterResponse` (058), batching and OTLP option docs (059), "durably on disk" without fsync and a control-character doc (060), bench claims about evlog and `.catch(() => {})` (062), "monogram chips" and "shared palette" (063).

### Dependency notes

- None of the plans depends on another. 057, 058, 059, 060 and 061 each add a patch changeset; 062 and 063 touch nothing under `packages/logixlysia/`.
- 059's Step 5 relies on `stringifyForLog` returning only valid JSON or `''`; 060 keeps that doc unchanged.

### Findings considered and rejected

- **Convert `LogixlysiaSingleton`, `EmptyElysiaSlot` and `LogixlysiaStore` to `type` aliases to drop the `@ts-expect-error` in `src/index.ts`:** it does compile, but it fails `typescript/consistent-type-definitions` in three places. A mapped-type design may work; it needs its own plan.
- **The second `@ts-expect-error` (`.as('scoped') as Logixlysia<TFields>`):** the cast is unsound (`derive` is `{}` in the chain's type); fixing it is a type-level design task, not a comment cleanup.
- **Comment-only `catch` blocks that swallow a throwing user hook** (`utils/report.ts`, `output/shutdown.ts`, `adapters/shared.ts` `createQueueReporter`, `desertant.ts` `report`, `utils/settle.ts`): `no-empty` requires a statement or comment, and every comment-free form fails `no-useless-return`, `unicorn/no-useless-undefined` or `promise/prefer-await-to-then`. The comment is the honest marker. Kept.
- **`/* benchmark noop */`, `/* consume */` and `storage.ts`'s `discard` body:** same reason, under `no-empty-function` outside tests.
- **Renames proposed only to carry a comment** (`settle` → `settleIgnoringFailure`, `flushChain` → `ioQueue`, `watch`, sampling `inFlight`, `raceWithTimeout`, the snippet checker's `line`/`header`, the video's frame-unit parameters): the comments carry a reason a name would not (bounded tracking, unbounded growth for WebSocket pseudo-requests, units). Kept.
- **Larger reshapes** (one table driving `LOG_FORMAT_REGEX` and `tokenMap`, splitting `closeRequest`, a shared `isErrorOutcome`, `runExclusive` for the keyed mutex, threading redaction depth, collapsing desertant's walker object, removing `peekContext`): each is a real refactor in hot or concurrent code and worth its own plan; the comments they would remove are accurate today.
- **`bunup.config.ts` `sourceBase` comment flagged as unverified:** verified true at `b2a8244` (without it the build nests under `dist/src/`). Kept.
- **`.not-prose` reset in `apps/docs/theme.css` flagged as dead:** Blume's own tabs, accordions, OpenAPI panels and mermaid blocks use `not-prose`. Kept, comment corrected in 063.
- **Extracting a shared terminal palette or replay helper in the docs homepage:** the maintainer keeps homepage data and classes inline per component.
- **Workflow and tape comments** (release split, permissions, VHS pin, `Wait` semantics, the deliberate `/chekout` typo): they record CI and tool decisions. Kept.

### Not audited this run

`apps/docs/content/**` (MDX prose and its code samples), `.agents/**` and `skills/**` (vendored skill docs), `CHANGELOG.md` files, and markdown under `.github/`.

### Delivery workflow

Unchanged from the September series below: one branch `improve/<nnn>-<slug>` and one PR per plan, atomic Conventional Commits with no `Co-Authored-By` trailer, PR bodies following `.github/pull_request_template.md` without a "Generated with" line, and labels matching the touched areas.

---

## September 2026 series (024–033)

Generated by the improve skill on 2026-09-19, from an audit of this repository at commit `478f40d` (v6.8.1, after the adapters / sampling / desertant releases). Numbering continues from the previous series (001–023, executed and closed 2026-08-10; its historical index lives in git history at commit `4e93d2b` and its two spike deliverables remain in `plans/spikes/`). The reference the maintainer supplied for this run was <https://github.com/evloghq/evlog>; its feature set was used as the yardstick for the direction findings below.

Execute in the order below unless dependencies say otherwise. Each executor: read the plan fully before starting, honor its STOP conditions, and update your row when done.

**Selection note.** This run was non-interactive, so the plans below are the advisor's default pick — the highest-leverage clusters — rather than a maintainer selection. Findings listed under "Audited but not planned" are ready to be turned into plans on request.

### Execution order & status

| Plan | Title | Priority | Effort | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| [024](024-export-http-error-and-lock-api-surface.md) | Export `HttpError` and the named `logixlysia` export; API-surface snapshot test; LICENSE in tarball; test gate on release | P1 | S | — | DONE — [PR #428](https://github.com/PunGrumpy/logixlysia/pull/428) — squash-merged 2026-09-19, reviewed 2026-09-19; factory renamed `createLogixlysiaPlugin` to satisfy Biome noRedundantDefaultExport; snapshot resolves dist/ in a child process to keep coverage clean |
| [026](026-adapter-batch-queue-ordering-and-error-routing.md) | Adapter batch queue: ordered sends, `flush()` awaits in-flight work, timer failures → `onError`, `Retry-After`, body release | P1 | M | — | DONE — [PR #426](https://github.com/PunGrumpy/logixlysia/pull/426) — squash-merged 2026-09-19, reviewed 2026-09-19 |
| [025](025-transport-flush-lifecycle.md) | Implement spike 020: `Transport.flush?/close?`, file-sink flush/close, `onStop` flush bounded by `flushTimeoutMs`, `flushLogixlysia()` | P1 | M | 026 | DONE — [PR #435](https://github.com/PunGrumpy/logixlysia/pull/435) — squash-merged 2026-09-19 (replaces #429 after #426 squash-merged; rebased over #427/#428), reviewed 2026-09-19; `flushTimeoutMs: 0` no longer reports a timeout, resolving a contradiction between plan Step 3 and Step 5 |
| [027](027-request-lifecycle-correctness.md) | Log a returned `Response`'s status; filtered custom logs no longer suppress the access log; one truthful error line after `afterHandle` errors; custom logs carry elapsed time; `store.beforeTime`; ALS reset | P1 | M | — | DONE — [PR #427](https://github.com/PunGrumpy/logixlysia/pull/427) — squash-merged 2026-09-19, reviewed 2026-09-19; `set.status` is always 200 in onAfterHandle on Elysia 1.4, so a returned Response wins unless set.status was assigned something else |
| [028](028-redaction-and-output-sanitization.md) | Redact sensitive query params; preserve `error.cause`; precise IPv4 + IPv6; sanitize console path and adapter error bodies; DSN out of errors; bound geo headers | P1 | M | — | DONE — [PR #430](https://github.com/PunGrumpy/logixlysia/pull/430) — squash-merged 2026-09-19, reviewed 2026-09-19 (1 REVISE round: first IPv6 pattern matched clock times and MAC addresses; now requires 8 groups or a `::` compression) |
| [029](029-docs-and-agent-instructions-accuracy.md) | Docs/README/SKILL.md/AGENTS.md accuracy; remove fictional `logFilter` fields; Biome as the VS Code formatter | P2 | M | 024 | DONE — [PR #434](https://github.com/PunGrumpy/logixlysia/pull/434) — squash-merged 2026-09-19 (replaces #431 after #428 squash-merged), reviewed 2026-09-19 |
| [030](030-wrap-ws-close-args-and-cleanup.md) | `wrapWs`: forward close code/reason, `try/finally` cleanup, binary payload type | P2 | S | — | DONE — [PR #439](https://github.com/PunGrumpy/logixlysia/pull/439) — squash-merged 2026-09-19, reviewed 2026-09-19 |
| [031](031-adapter-redirects-and-endpoint-validation.md) | Adapters: `redirect: 'error'` on ingest, validate endpoint URLs at construction | P2 | S | — | DONE — [PR #438](https://github.com/PunGrumpy/logixlysia/pull/438) — squash-merged 2026-09-19, reviewed 2026-09-19; `transportError` gained an `ErrorOptions` arg for `cause`; Better Stack bare-origin URLs gain a trailing slash from URL normalisation (wire-identical) |
| [032](032-rotation-timestamp-and-config-validation.md) | Non-fatal gzip in rotation; `SYS:`/`UTC:` timestamp prefixes; threshold and `maxFiles` validation | P2 | S | — | DONE — [PR #440](https://github.com/PunGrumpy/logixlysia/pull/440) — squash-merged 2026-09-19, reviewed 2026-09-19; compression-failure test stubs `fs.promises.writeFile` for `.gz` targets because the rotated filename carries an hrtime suffix |
| [033](033-color-output-tests.md) | Tests for the colorized console path | P2 | S | — | DONE — [PR #442](https://github.com/PunGrumpy/logixlysia/pull/442) — squash-merged 2026-09-19, reviewed 2026-09-19 (1 REVISE round: tests exposed that the method was padded before the colour lookup, so method colours never applied; fixed in the same PR with a changeset) |

Status values: TODO | IN PROGRESS | DONE | BLOCKED (with one-line reason) | REJECTED (with one-line rationale)

### Delivery workflow (applies to every plan)

Carried over from the previous series:

- **One PR per plan.** Branch off `main` as `improve/<nnn>-<slug>`; open a separate PR targeting `main`. A dependent plan branches only after its prerequisite PR has merged. When a plan is executed via `/improve exec <nnn>`, the reviewer pushes the branch and opens the PR immediately after an APPROVE verdict (standing maintainer authorization, recorded 2026-07-27). Merging remains the maintainer's decision. PR bodies follow `.github/pull_request_template.md`, with verification-gate results under "Additional Notes".
- **Atomic conventional commits** (`fix(output): …`, `test(adapters): …`, `docs: …`). Do NOT add a `Co-Authored-By: Claude` trailer.
- **Changesets.** Any plan whose diff touches `packages/logixlysia/` adds `.changeset/<slug>.md` (the exact text is inside each plan). Bumps: **minor** for 024 (new exports) and 025 (new `Transport` members + `flushTimeoutMs`); **patch** for 026, 027, 028, and 029's README change.
- Verification gates (all green at `478f40d`): `bun run lint`, `bun run typecheck`, `cd packages/logixlysia && bun test` (395 pass), `bun run build`. Benchmarks via `bun run bench` are a manual regression check for 027 and 028.

### Dependency notes

- **026 → 025**: `onStop` calls each adapter's `flush()`; that call is only meaningful once `flush()` awaits every batch queued before it (026 Step 1). Doing 025 first would ship a shutdown hook that can resolve while sends are still in flight.
- **024 → 029**: the docs plan writes `import { HttpError } from 'logixlysia'` and keeps the README's named-import example; both are true only after 024.
- **025 and 027 both edit `src/index.ts`** (025 adds `.onStop`; 027 rewrites `onRequest`/`onAfterHandle`/`onError` and the logger wrapper). Whichever lands second rebases; the hunks do not overlap.
- **026 and 028 both edit `src/adapters/shared.ts`** (026 the queue; 028 one line in `attemptPost`). Trivial rebase.
- **029 Step 5** references `flushLogixlysia`/`onStop` only if 025 has merged; the plan says how to handle either case.

### Audited but not planned (ready on request)

Verified findings that did not make the default selection. Each is S effort unless noted; evidence is in the plan-style references below.

- **`wrapWs` drops the close code/reason and is not exception-safe** — `src/websocket/wrap-ws.ts:73–80` forwards only `ws` to `hooks.close`, while Elysia calls `close(ws, code, reason)`; user hooks run before cleanup with no `try/finally`, so a throwing hook leaks the connection's context bag and skips the "closed" line; `payloadType: typeof message` cannot distinguish binary frames. Fix: forward `(ws, code, reason)`, log `{ code, reason }`, wrap in `try/finally`, use `ArrayBuffer.isView`.
- **A failing gzip aborts retention cleanup and double-reports** — `src/output/rotation-manager.ts:80–89` reports then rethrows; `performRotation` (`:173–189`) awaits it unguarded so `maxFiles` cleanup is skipped; `file-sink.ts:163–175` reports the same error again. Fix: catch around `compressFile` in `performRotation`; report once.
- **`timestamp.translateTime` ignores pino-pretty's `SYS:`/`UTC:` prefixes** — `create-logger.ts:36–57` renders `SYS:standard` literally (no timestamp at all). Fix: strip/handle the prefix; special-case `standard`.
- **Missing config validation** — `slowThreshold > verySlowThreshold` yields a green line with a slow badge (`create-logger.ts:100–113`); numeric `maxFiles ≤ 0` deletes rotated files (`utils/rotation.ts:65–72`, `rotation-manager.ts:140–146`). Fix: validate in `resolveOptions`.
- **Credentialed POSTs follow cross-origin redirects; endpoints unvalidated** — `shared.ts:111–116` uses default `redirect: 'follow'` with vendor credential headers (`DD-API-KEY`, `X-ClickHouse-Key`, Basic auth); env-supplied URLs are never parsed at construction (`datadog.ts:61,100`, `axiom.ts:60–62`, …). Fix: `redirect: 'error'`; a `parseEndpoint()` helper that throws at construction. MED confidence on the redirect exposure (runtime-dependent).
- **Sentry: one random `trace_id` per record** — `sentry.ts:73–78` falls back to `randomTraceId()` per entry, scattering one request's logs across N synthetic traces. Fix: derive from `context.requestId` when present. MED confidence on the UX impact.
- **Colorized console path has zero test coverage** — `create-logger.ts` is at 79 % lines; every `useColors` branch is dead under `bun test` because `isTTY` is false. Fix: inject the flag and assert ANSI output. This is also the prerequisite for ever replacing `chalk` with `util.styleText`.
- **Rotation/sink error paths under-tested** — `rotation-manager.ts` 81 %, uncovered ranges are the failure branches. Fix: drive against an unwritable temp path (M).
- **Adapter timeout/abort and non-`Error` rejection untested** — `shared.ts:117–123`; `stubFetch` never rejects. Partly covered by 026 Step 4.
- **Coverage gate cannot fire** — `bunfig.toml` floor is 0.51/0.48 vs 97 % actual. Deliberately pinned to per-file minimums by plan 014; raise to ~0.90 only after the color and rotation tests above land.
- **`pino`/`pino-pretty` are loaded at import time** even though construction is lazy (`logger/index.ts:1–2`); both are hard dependencies. Investigate-only: moving them to optional peers + `createRequire` changes a public access model (`store.pino`). Not a fix plan.
- **No pre-commit hook; `.claude` hook formats the whole repo per edit** — add `lefthook` on staged files; scope the Claude hook. `turbo.json` `test` has no `inputs`/`outputs`.

### Direction (options for the maintainer, grounded in this repo vs. evlog)

Not ranked against bugs. Each would become a design/spike plan, not a build-everything plan.

1. **Route include/exclude for the access log + a tail-sampling predicate.** `LogFilter` has only `level` (`types/config.ts:32–38`); the glob compiler and matcher already exist and run per request (`sampling/glob.ts`, `sampling/index.ts`), so `logFilter.ignorePaths`/`include` is near-zero new machinery. `TailSamplingConfig` is a closed `{durationMs, paths, status}` struct; `enrichers` already accept arbitrary functions, so a `keep?: (outcome) => boolean` escape hatch is the missing symmetry. evlog: `include`/`exclude` globs and `keep` in `shared/middleware.ts`. Trade-off: a third "what gets logged" concept next to `logFilter.level` and `sampling`; exclusion vs. sampling precedence must be documented.
2. **A public transport-middleware kit.** `withRedaction` (`desertant.ts`) and `createHttpTransport`/`createBatchQueue`/`postWithRetry` (`adapters/shared.ts`, used by all nine adapters) are the same "wrap a transport" pattern, unnamed and unexported. A `logixlysia/transports` subpath exposing them lets third parties write adapter #10 without a PR here. evlog: `pipeline.ts` (`createDrainPipeline`). Trade-off: freezes `BatchTransportOptions` and flatten semantics as public contract; may be over-engineering if nine first-party adapters cover demand. Spike, not build. Sequence after 025/026.
3. **Make the logger observable to itself.** Every loss path is silent: head-sampling drops and the per-request buffer cap (`sampling/index.ts: 145–170`), desertant queue-full drops (own `onError` only), adapter batches that exhaust retries. An `onDropped({ reason, count })` sibling to `onError`, batched off the hot path, is the cheapest honest answer to "are we dropping logs?". evlog: `onDropped`, `diagnostics.ts`. Trade-off: callback first is reversible; a `diagnostics_channel` design is not.
4. **First-party test transport + contributor `create-adapter` skill.** Capture transports are hand-rolled in ~8 test files (`__tests__/sampling/plugin.test.ts:13`, `plugin/logixlysia.test.ts:7`, …) and users have no documented way to assert on logs. Nine templated adapter files with no template or checklist (bunup entry, `exports`, test, docs page, `meta.ts`, changeset) is how `HttpError` shipped unexported. evlog: `adapters/memory.ts`, `.agents/skills/create-adapter`. Trade-off: a public `logixlysia/testing` subpath is a permanent API for something mostly internal; a private `_helpers/transport.ts` may be the honest scope.

evlog features judged **not worth adopting** for an Elysia plugin: audit logging with hash chains, client/browser logging, the CLI and observability score, error catalogs (`HttpError.code`/`link` already cover the benefit), manual wide-event `emit()` (auto-emission is the documented differentiator), an `fs` adapter (file logging with rotation is core), mutation testing in CI (the API snapshot in 024 is higher leverage per hour), and a docker-compose e2e sandbox (adapters are fetch-stubbed only; revisit if a wire-format bug ships).

### Findings considered and rejected

Recorded so nobody re-audits these:

- **Adapter duplication**: all nine adapters route through `createHttpTransport` (or `otlp-core.ts` which does); each file is genuinely vendor-specific body shaping. Well-factored; nothing to consolidate.
- **Four deep-walk implementations** (`redact.ts`, `desertant.ts`, `shared.ts flattenInto`, `create-logger.ts` tree walker): different semantics on purpose (in-place with cycle guard vs. async rebuild with path-scoped `seen` vs. depth-3 flatten vs. display). A shared walker would need four behaviour flags; more complexity than the ~60 lines saved.
- **`exports` lacks a `require` condition** (attw `CJSResolvesToESM`, node10 `NoResolution`): engines `node >= 24`, peer is Elysia; no consumer is on `require()`/node10. Not worth a CJS build.
- **`chalk` → `util.styleText`**: would drop a dependency, but the color path has zero tests today; a blind rewrite of the default output. Revisit after color tests exist.
- **`bun audit` advisories** (37): all reachable only via `apps/docs` (blume/astro), `packages/bench` (evlog/express) and `apps/elysia` (`@elysiajs/swagger`); zero paths through `workspace:logixlysia`. The published package's deps (`chalk`, `pino`, `pino-pretty`) are clean.
- **`typescript` pinned `6.0.3` at root vs `^6.0.3` in leaves**: cosmetic; the consumer-facing floor is the proven peer `>=5.0`.
- **`typecheck` dependsOn `^build`**: correct — `apps/*` import the package through `exports` → `dist/`.
- **`mock.module` leakage in `__tests__/otel/otel-mock.test.ts`**: no new evidence; `otel.test.ts` already documents and tolerates it.
- **`.state('pino', …)` exposure**: documented public API; free until first access because the pino Proxy is lazy.
- **`Logger` vs `RequestScopedLogger` two shapes**: intentional. Minor gap: `TFields` typing applies only to the derived `log`, not `store.logger` — fold into whatever next touches `types/logger.ts`.
- **`beforeHandle` short-circuits losing the access log**: verified NOT a bug — Elysia 1.4 still runs `afterHandle` when `beforeHandle` returns.
- **`beforeTime ?? BigInt(0)` producing a huge duration**: `elapsedMs` treats `0n` as a sentinel and returns `0`; the only path that hits it is fixed by plan 027.
- **`desertant.ts` "poisoned promise tail"**: verified NOT a bug — the task never rejects (all failure paths are caught inside `log`), so a failing record cannot block later records.
- **`desertant.ts` shared sub-object marked `[Circular]`**: NOT a bug — the `seen` set is copied per branch, so a non-cyclic shared reference is redacted twice, not flagged.
- Carried over from the previous series (still rejected): ReDoS in redaction regexes (bounded, benchmarked linear); path traversal via rotation paths (operator config); `ai.ts` exfiltration (local only); committed secrets (re-scanned clean, no tracked `.env`); files-sdk integration; per-PR/scheduled bench in CI.

### Not audited this run

Standard depth: hotspot-weighted, key package. Not covered: `apps/docs` application code (Astro/Blume components, `blume.config.ts`), the `.github/workflows` beyond `validate.yml`/`release.yml`/`security.yml` skims (terminal-recording, labeler, docs-redeploy were not reviewed), `packages/bench` correctness, and the draft Elysia 2 migration branch (PR #371). Adapters were audited against their fetch-stubbed tests, not a live backend.
