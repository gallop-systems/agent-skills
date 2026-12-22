# PR review in CI

Runs the [`pr-review`](../../plugins/pr-review/skills/pr-review/SKILL.md) skill on a pull request and posts the confirmed findings inline, under the reviewer's own GitHub App name. The brief and judge prompts are read from the skill's files, so editing the skill changes the CI reviewer too.

| Job | Runs | Holds |
|---|---|---|
| Prepare | Decides whether to review, writes the diff | read-only GitHub token |
| Brief | Claude, file reading only | Claude key |
| Review | `codex exec` with the brief, read-only | OpenAI key |
| Judge | Claude, file reading only | Claude key |
| Post | A script, no model | the app's key |

Differences from running the skill locally: the review step is `codex exec` with the skill's prompt and a findings schema, not `codex review`; the linked ticket's text is not in the brief; deep mode is not available.

## One-time setup

1. **Create the GitHub App** in the organization's settings (Developer settings, GitHub Apps). Name it `gallop-reviewer`, turn the webhook off, and give it one repository permission: **Pull requests: read and write**. Generate a private key.
2. **Install the app** on the repositories that will use it.
3. **Add the secrets** as organization secrets, limited to those repositories:
   - `REVIEWER_APP_CLIENT_ID` and `REVIEWER_APP_PRIVATE_KEY` (the whole `.pem` file)
   - `OPENAI_API_KEY`
   - `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`) or `ANTHROPIC_API_KEY`

## Add it to a repository

Save this as `.github/workflows/pr-review.yml` on the default branch. Comments only start workflows that are on the default branch.

```yaml
name: PR review

on:
  pull_request:
    types: [opened, ready_for_review]
  issue_comment:
    types: [created]

permissions:
  contents: read
  pull-requests: read

jobs:
  review:
    if: >-
      (github.event_name == 'pull_request' && !github.event.pull_request.draft) ||
      (github.event.issue.pull_request && startsWith(github.event.comment.body, '@gallop-reviewer review'))
    concurrency:
      group: pr-review-${{ github.event.pull_request.number || github.event.issue.number }}
      cancel-in-progress: false
    uses: gallop-systems/agent-skills/.github/workflows/pr-review.yml@main
    secrets:
      OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
      CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
      ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
      REVIEWER_APP_CLIENT_ID: ${{ secrets.REVIEWER_APP_CLIENT_ID }}
      REVIEWER_APP_PRIVATE_KEY: ${{ secrets.REVIEWER_APP_PRIVATE_KEY }}
```

## Behaviour

- It reviews a pull request once, when it is opened ready or marked ready. A push does not start another review. Comment `@gallop-reviewer review` for that; it needs write access and also works on drafts.
- Forks are never reviewed. Pull requests opened by bots are reviewed only when someone asks.
- It always comments. It never approves or requests changes, so it does not affect the merge gate.
- A failed step fails the check and posts nothing.
- Its earlier threads are not resolved for you. A finding that is still present is listed in the summary instead of being posted again.
- The context, brief and verdicts are kept as workflow artifacts for 7 days.

## Tests

```bash
node --test ci/pr-review/*.test.mjs
```
