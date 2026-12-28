---
'logixlysia': patch
---

A log call with objects that refer to each other, such as users with their roles and roles with their users, no longer blocks the server or writes a line of many megabytes. Ten such objects took about 3 seconds of CPU in text mode and wrote a 137 MB line in JSON.

An object that appears more than once is still written each time while the line is short. Once the line is longer than 16,384 characters, an object that is already in it is written as `[Repeated]`. An id, a date or a URL is written each time, as text. A JSON line still has each object in full once, down to 64 levels, and an object inside itself is still `[Circular]`. That now holds for one whose `toJSON` returns a new object each time, which was written 64 levels deep before. A value in which no object appears twice is written as before, at any length.

In the tree under a text line, an object can come after those characters once more in a row of its own and once more in a list. Without `autoRedact`, an object that getters return, and whose `toJSON` returns a new object each time, can still be written once for each getter.

A text line ends a value after 2,048 characters, so there `[Repeated]` can also stand for an object in the part that an earlier row cut off.
