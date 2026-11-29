---
'logixlysia': patch
---

`resolveOptions({ preset })` now returns a config object of its own. Before, a call without `config` returned the preset's shared defaults, so changing the result changed the preset for every logger created afterwards, including `autoRedact` under `prod`.
