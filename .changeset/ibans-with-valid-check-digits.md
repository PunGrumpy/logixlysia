---
'logixlysia': minor
---

`autoRedact`, which the `prod` preset turns on, now masks IBANs in log messages, context values and errors. An IBAN, written compact or in groups of four, is masked when it has its country's length and its two check digits hold, so an uppercase id such as `JP42K9X2M7QZ4H8R` and the words written after an IBAN stay as they are. If you added your own IBAN pattern to `redactPatterns`, you can remove it.
