---
'logixlysia': patch
---

An error of your own, or from a library such as Mongoose or Sequelize, that is named `ValidationError` is now logged like any other error, with its message and stack. Before, it was logged as `Validation failed (request)` with neither. Elysia's own validation errors are still summarised on both Elysia lines, including one thrown by Elysia 2's `Validator` when your code calls it.
