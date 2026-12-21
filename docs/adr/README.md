# Architecture Decision Records (ADRs)

This directory contains the Architecture Decision Records for this project. Each ADR captures a significant architectural decision, the context in which it was made, the alternatives that were considered, and the consequences of the choice.

## What is an ADR?

An Architecture Decision Record is a short document that records a single architectural decision. ADRs are immutable: once accepted, an ADR is not edited to reflect new decisions — instead, a new ADR is written that supersedes it. This preserves the history of *why* the system looks the way it does.

We follow the [MADR](https://adr.github.io/madr/) (Markdown Architectural Decision Records) format. See [`template.md`](./template.md) for the template to copy when writing a new ADR.

## Index

| # | Title | Status | Summary |
|---|-------|--------|---------|
| [0001](./0001-use-stellar-soroban-over-ethereum.md) | Use Stellar/Soroban over Ethereum | Accepted | Stellar's low fees, fast finality, and native asset support make it a better fit for high-volume, low-value payments than Ethereum. |
| [0002](./0002-use-paystack-for-ngn-payments.md) | Use Paystack for NGN payments | Accepted | Paystack provides reliable NGN collection and payout rails with strong local coverage and a developer-friendly API. |
| [0003](./0003-use-postgresql-over-nosql.md) | Use PostgreSQL over a NoSQL store | Accepted | Relational integrity, transactional guarantees, and mature tooling outweigh the flexibility of a NoSQL store for our financial data. |
| [0004](./0004-use-madr-format-for-adrs.md) | Use MADR format for ADRs | Accepted | MADR is a widely adopted, lightweight Markdown format that captures context, options, and consequences without heavy process. |
| [0005](./0005-use-monorepo-structure.md) | Use a monorepo structure | Accepted | A single repository simplifies cross-cutting changes, shared tooling, and coordinated releases across services. |

> **Note:** Keep this table in sync whenever an ADR is added or its status changes.

## Numbering convention

- ADRs are numbered sequentially with a zero-padded four-digit prefix: `0001`, `0002`, `0003`, …
- The number is assigned when the ADR is created and never reused, even if the ADR is later rejected or superseded.
- File names use the pattern `NNNN-short-kebab-case-title.md`.
- The number in the file name must match the number in the ADR's title heading.

## Status values

Each ADR has one of the following statuses:

- **Proposed** — under discussion, not yet agreed.
- **Accepted** — agreed and in effect.
- **Rejected** — considered and declined.
- **Superseded** — replaced by a newer ADR (link to the replacement).
- **Deprecated** — no longer relevant, but not replaced.

## How to add a new ADR

1. **Check for an existing ADR.** Search this directory first — if a decision is already recorded, consider whether you need a new ADR or an amendment via a superseding ADR.
2. **Copy the template.** Duplicate [`template.md`](./template.md) to `NNNN-short-kebab-case-title.md`, where `NNNN` is the next available number.
3. **Fill in the sections.** Complete the title, status (`Proposed`), context, decision, considered options, and consequences. Be concise but specific — future readers should understand *why* without needing to ask.
4. **Open a pull request.** ADRs are reviewed like code. Discussion happens in the PR; once approved, the status moves to `Accepted`.
5. **Update this index.** Add a row to the table above with the number, a link to the file, the status, and a one-line summary.
6. **Link from related docs.** If the ADR affects setup, architecture, or contribution guidance, link to it from `README.md` or `CONTRIBUTING.md` as appropriate.

## When to write an ADR

See the "Architecture Decision Records" section in [`CONTRIBUTING.md`](../../CONTRIBUTING.md) for guidance on when an ADR is required. In short: write one when a decision is architecturally significant — it affects structure, dependencies, data storage, external integrations, or is expensive to reverse.