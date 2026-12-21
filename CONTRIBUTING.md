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

## Architecture Decision Records

We record significant architectural decisions as **Architecture Decision Records (ADRs)** so future contributors understand *why* the system is designed the way it is. ADRs live in [`docs/adr/`](docs/adr/) — see [`docs/adr/README.md`](docs/adr/README.md) for the full index and process.

### When to write an ADR

Write an ADR when a change involves any of the following:

- **A new dependency** — adding a library, framework, or tool that becomes part of the runtime or build.
- **A data store** — introducing or replacing a database, cache, queue, or other persistence layer.
- **An external provider** — integrating a third-party service (payments, identity, messaging, blockchain, etc.).
- **A cross-cutting architectural change** — anything that affects multiple modules or teams, changes a public contract, or is hard to reverse later.

If you are unsure whether a decision warrants an ADR, open an issue or ask in the PR — it is better to record a decision than to lose its context.

### How to write one

1. Copy [`docs/adr/template.md`](docs/adr/template.md) (MADR format) to a new file in `docs/adr/`.
2. Name the file using the numbering convention: `NNNN-short-kebab-case-title.md`, where `NNNN` is the next zero-padded four-digit number (e.g. `0006-use-paystack-for-ngn-payments.md`). Check `docs/adr/README.md` for the highest number in use.
3. Fill in the template: **Context**, **Decision**, **Consequences**, and **Alternatives considered**. Keep it concise and factual.
4. Add a link to your new ADR in the index table in [`docs/adr/README.md`](docs/adr/README.md).

### Review and merge process

- ADRs are reviewed like any other change, in the same pull request as (or ahead of) the implementation.
- At least one maintainer must approve the ADR before it is merged.
- Once merged, an ADR is **immutable**. If a decision is later reversed or superseded, do not edit the original — write a new ADR and mark the old one as superseded in its status and in the index.
- Link the ADR from the relevant code or PR description where helpful.

## Pull requests

- Keep changes focused and scoped to the linked issue.
- Describe what changed and why in the PR description.
- Make sure all CI checks pass before requesting review.