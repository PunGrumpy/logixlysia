---
'logixlysia': patch
---

An `autoRedact` or `useAsyncLocalStorage` that is not a boolean, an `onError` that is not a function and a `logFilePath` that is not a string are now rejected when the plugin is created, with an error that names the option. Before, `autoRedact: 'true'`, as read from an environment variable, started the app with redaction off and logged secrets in clear text; such an app now fails to start until the value is a boolean.
