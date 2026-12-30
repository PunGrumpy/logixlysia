# Review eval

`pr-review` replays 13 merged pull requests to a reviewer and counts two things: the real bugs it reports, and the false alarms it raises on clean changes. The prompt holds `AGENTS.md` and `CONTRIBUTING.md` from your checkout. Run it before and after you change either file, and keep the change only if the scores hold. To measure a review skill, load it in the reviewer command.

The runner is [codebase-eval](https://github.com/ericzakariasson/skills/tree/main/skills/codebase-eval), pinned by commit and checksum in `scripts/review-eval.ts`.

## Run it

You need Bun, Python 3.9 and the `claude` command, signed in. From the repository root:

```bash
bun scripts/review-eval.ts <run-id>
```

`reviewer.sh` reviews each pull request, and `judge.sh` decides whether a reported finding is the known bug. Flags after the run id go to the runner: `--split dev --reps 1` is a quick check, and `--baseline` marks a run of unchanged rules.

To use another model, set `REVIEW_CMD` and `JUDGE_CMD` to commands that read a prompt on stdin and print the answer. They run in an empty folder, so give absolute paths. The reviewer must have no tools, and must load no instructions except a skill you are measuring. With tools it can look up the answer in `cases/` or on GitHub.

To compare two runs made with the same commands:

```bash
python3 .evals/.cache/eval.py compare .evals/pr-review <before> <after>
```

Runs stay on your machine, in `pr-review/runs`. Make two `--baseline` runs first, because the score moves between identical runs.

## The cases

| Split   | With bugs               | Clean |
| ------- | ----------------------- | ----- |
| dev     | 3 pull requests, 4 bugs | 3     |
| holdout | 4 pull requests, 8 bugs | 3     |

The holdout has the newest pull requests. Read only its totals, and do not open its cases while you tune rules, or the score stops meaning anything.

- **With bugs.** The diff is the commit a review comment was made on, before the fix. The bugs are the inline comments on source code that reproduce on that commit and are gone after the merge.
- **Clean.** The merged diff. At least 90% of the source lines it added are still unchanged on `main`.

A bug counts as caught when at least two of three reviews report it as `important`. A bug reported as `nit` is a miss. Only `important` findings on a clean pull request count as false alarms.

`bundles/` holds the diff and the files around it, so the prompts do not depend on GitHub keeping old commits.
