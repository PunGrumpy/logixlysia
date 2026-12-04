---
'logixlysia': patch
---

`withRedaction` now walks 8 nested levels of a record by default instead of 4. At 4, the innermost cause of an error with three causes, which is the depth the plugin logs, and context nested four levels deep were delivered without passing through the model. Set `maxDepth` to keep a shallower walk.
