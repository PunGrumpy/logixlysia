---
'logixlysia': patch
---

`userAgentEnricher` no longer reports PowerShell, Office and Outlook on Windows as `ua.os: 'ChromeOS'`. Their user agents contain the word `Microsoft`, which matched the ChromeOS pattern, and they are now logged as `Windows` when they name `Windows NT`, and without `ua.os` when they name no system. Chromebooks are still logged as `ChromeOS`.
