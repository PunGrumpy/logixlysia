---
'logixlysia': patch
---

`autoRedact` masks a run of digits as a card number only when it has a major card network's prefix and length (Visa, Mastercard, American Express, Discover, UnionPay, JCB, Diners Club), and never inside a UUID. Before, about one numeric id or millisecond timestamp in ten, and about one UUID in eight thousand, passed the card check and was written as `[REDACTED]`.
