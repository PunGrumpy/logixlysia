---
'logixlysia': patch
---

A `config` option set to `null` now counts as unset, as the docs say, so it no longer overrides a preset value. Before, `autoRedact: null` under the `prod` preset turned redaction off. `redactKeys`, `redactPatterns`, `timestamp`, `consoleFormat`, `fileFormat`, `customLogFormat`, `slowThreshold`, `verySlowThreshold`, `transports`, `flushTimeoutMs`, `waitUntil` and `enrichers` no longer throw on `null` at startup; they get their default. `requestId: null` still throws.
