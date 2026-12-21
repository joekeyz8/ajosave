# Contributing

Thanks for your interest in contributing! This guide covers the basics.

## Getting started

1. Fork the repository and clone your fork.
2. Install dependencies (see the project README).
3. Create a feature branch off `main`.

## Commit hooks

This repository uses [Husky](https://typicode.github.io/husky/) to run checks before you commit. The pre-commit hook runs [Gitleaks](https://github.com/gitleaks/gitleaks) to scan staged changes for secrets (API keys, tokens, credentials).

- If Gitleaks detects a potential secret, the commit is **blocked**. Remove the secret from your changes and rotate it if it was ever pushed.
- If a finding is a **false positive**, add a suppression entry to `.gitleaksignore` (keyed by the finding's fingerprint) and commit that change alongside your work.

You can run the scan manually at any time:

```sh
gitleaks detect --source . --config .gitleaks.toml
```

## CI gates

In addition to the pre-commit hook, the `secrets-scan` workflow runs Gitleaks on every pull request as an additional gate. A PR will not pass checks if secrets are detected.

## Changelog

Every pull request must include an entry in [`CHANGELOG.md`](./CHANGELOG.md) describing the change. Changelog entries are required for all user-facing changes — new features, bug fixes, breaking changes, and security fixes.

- Add your entry under the **`Unreleased`** section at the top of `CHANGELOG.md`.
- Follow the [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format and place your entry under the appropriate heading:
  - **Added** — for new features
  - **Changed** — for changes in existing functionality
  - **Deprecated** — for soon-to-be removed features
  - **Removed** — for features removed in this release
  - **Fixed** — for bug fixes
  - **Security** — for security-related changes
- Write entries in the imperative mood, from the perspective of the user (e.g. `Add certificate verification endpoint`), and reference the relevant issue or PR number where applicable.
- Do not create a new version heading yourself — maintainers move entries from `Unreleased` into a dated version section at release time.

Pull requests without a changelog entry will not be merged.

## Pull requests

- Keep changes focused and scoped to the linked issue.
- Describe what changed and why in the PR description.
- Include a `CHANGELOG.md` entry under `Unreleased` (see [Changelog](#changelog)).
- Make sure all CI checks pass before requesting review.