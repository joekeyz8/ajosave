# Contributing

Thanks for your interest in contributing! This guide covers the basics.

## Getting started

1. Fork the repository and clone your fork.
2. Install dependencies (see the project README).
3. Create a feature branch off `main`.

## Secret scanning

This repository uses [Gitleaks](https://github.com/gitleaks/gitleaks) to prevent secrets (API keys, tokens, credentials, private keys) from being committed. Secret scanning runs in two places:

1. **Locally**, via a Husky pre-commit hook that scans your staged changes before every commit.
2. **In CI**, via the `secrets-scan` workflow, which is a **required status check** on every pull request.

### 1. Install Gitleaks locally

The pre-commit hook requires the `gitleaks` binary to be available on your `PATH`. Install it using your platform's package manager:

**macOS (Homebrew):**

```sh
brew install gitleaks
```

**Linux / macOS (install script):**

```sh
curl -sSfL https://raw.githubusercontent.com/gitleaks/gitleaks/master/scripts/install.sh | sh -s -- -b /usr/local/bin
```

**Windows (Chocolatey):**

```powershell
choco install gitleaks
```

Verify the installation:

```sh
gitleaks version
```

### 2. Install the Husky pre-commit hook

Husky hooks are installed automatically when you run `npm install` (via the `prepare` script, which runs `husky install`). If you cloned the repository before hooks were added, or if hooks are not running, install them manually:

```sh
npm run prepare
# or, equivalently:
npx husky install
```

This wires up `.husky/pre-commit`, which runs `gitleaks detect` against your staged changes before every commit.

- If Gitleaks detects a potential secret, the commit is **blocked**. Remove the secret from your changes and rotate it if it was ever pushed.
- Do **not** bypass the hook with `--no-verify`; the CI check will catch the secret anyway and block the PR.

### 3. Run the scan manually

You can run the same scan the hook and CI run at any time:

```sh
gitleaks detect --source . --config .gitleaks.toml
```

To scan only staged changes (what the pre-commit hook does):

```sh
gitleaks protect --staged --config .gitleaks.toml
```

### 4. Suppress false positives

If Gitleaks flags something that is not a real secret (for example, a test fixture or documentation example):

- **Prefer** adding a narrowly scoped allowlist entry to `.gitleaks.toml` (e.g. a specific path, regex, or rule exclusion).
- For one-off findings, add the finding's fingerprint to `.gitleaksignore` (one fingerprint per line). The fingerprint is printed in the Gitleaks output.

Commit the suppression change alongside your work and explain in the PR description why the finding is a false positive. Never suppress a real secret — rotate it instead.

### 5. CI gate

The `secrets-scan` workflow runs Gitleaks on every pull request and is configured as a **required status check**. A PR cannot be merged if secrets are detected. Make sure the check passes before requesting review.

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