---
'logixlysia': patch
---

The Datadog transport now tags each log with `git.commit.sha` and `git.repository_url`, so a stack trace in a log links to the lines of your repository once Datadog's source code integration is set up. The commit comes from `DD_GIT_COMMIT_SHA`, or else from the record's `context.deployment.commit` that `deploymentEnricher()` adds. The repository comes from `DD_GIT_REPOSITORY_URL`, or else from the GitHub Actions or Vercel git variables. A tag written in `DD_TAGS` wins over the GitHub and Vercel guesses and over the record's commit, `DD_GIT_COMMIT_SHA` and `DD_GIT_REPOSITORY_URL` win over `DD_TAGS`, and the `tags` option wins over every source. Whatever the source, a user name or token in the repository URL is removed.
