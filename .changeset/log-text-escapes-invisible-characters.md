---
'logixlysia': patch
---

Console text lines and text file lines now write the Unicode line and paragraph separators, the bidirectional controls, the zero-width space, the word joiner and the byte order mark as visible `\uXXXX` escapes. Before, text from a request could use them to make one line look like two in some viewers, or to change how the rest of a line reads in a terminal. A line cut at the length limit no longer ends in half of a surrogate pair.
