---
'logixlysia': patch
---

`createPostHogTransport` now sends a record with no user id as an anonymous event (`$process_person_profile: false`) when you have not set `distinctId`. Before, every such record was an identified event on one `logixlysia-server` person, which PostHog bills at up to four times the anonymous price. That person stops receiving new events, so your PostHog person counts and its profile change; records with a user id, and every record when you set `distinctId`, are sent as before.
