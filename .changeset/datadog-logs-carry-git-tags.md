---
'logixlysia': patch
---

The Datadog transport now tags each log with `git.commit.sha` and `git.repository_url`, so a stack trace in a log links to the lines of your repository once Datadog's source code integration is set up. The commit comes from `DD_GIT_COMMIT_SHA`, or else from the record's `context.deployment.commit` that `deploymentEnricher()` adds. The repository comes from `DD_GIT_REPOSITORY_URL`, or else from the GitHub Actions or Vercel git variables, with any user name or token in the URL left out. Before, both tags had to be written by hand in `tags` or `DD_TAGS`, and those still win.
