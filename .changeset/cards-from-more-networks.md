---
'logixlysia': patch
---

`autoRedact` masks Maestro, Mir, RuPay, Verve, Elo and Troy card numbers again. Since 6.19.0 a number had to have the prefix and length of one of seven networks to count as a card, so full card numbers from these debit networks reached the console, log files and transports in clear.
