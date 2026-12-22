---
'logixlysia': patch
---

`createPostHogTransport` now sends `$geoip_disable: true` on its events. PostHog looked up the address an event came from, which is your server's, so each log line with a `userId` moved that person to the data centre's city. The `$geoip_*` properties that held the server's location stop appearing on new events, and logs no longer change a person's location. To get a location, put the client's address in a top-level `$ip` field of the record. A `$geoip_disable` you set there yourself is kept.
