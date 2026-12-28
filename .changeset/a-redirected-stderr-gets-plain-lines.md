---
'logixlysia': patch
---

`bun app.ts 2> errors.log` in a terminal now writes plain lines to the file, with the level as a word, the full date and long values up to 2,048 characters. Only stdout was checked, so the file got color codes, a time without a date and values cut at 200 characters, and a search for `ERROR` found nothing. On Bun 1.3 an `ERROR` line in that file still starts and ends with color codes, because its `console.error` prints in red whenever stdout is a terminal. `NO_COLOR=1` turns that off, and the colors in the terminal too. With only stdout redirected, warnings and errors now keep their colors in the terminal.
