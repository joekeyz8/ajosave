# Coverage Ownership

Every part of Ajosave that handles money, identity or sessions has a named owner and its own
coverage gate, so a regression in a critical area cannot be hidden by gains elsewhere.

## How it fits together

| Piece | File | Role |
|---|---|---|
| Who reviews | `.github/CODEOWNERS` | Requests review from the owner of every touched path. |
| Who is accountable for coverage | `codecov.yml` → `component_management` | One Codecov component (and project status) per area. |
| Global floor | `jest.config.js` → `coverageThreshold` | 80% lines/functions/branches/statements globally, plus per-directory thresholds for `src/server/services` (≥ 70%) and `src/lib` (≥ 80%), enforced in `ci.yml` via `npm test -- --coverage`. |
| Generated files excluded | `jest.config.js` → `coveragePathIgnorePatterns` | Keeps generated/build output out of the coverage numbers so it cannot inflate or dilute a module's score. |
| Per-file breakdown | `codecov.yml` → `component_management` + Codecov upload | Each component (and each file within it) is reported separately, so a 0% module is visible even when utility files are well covered. |
| Guard against drift | `src/__tests__/coverage-ownership.test.ts` | Fails CI if a component path is missing on disk or has no specific CODEOWNERS rule. |

## Components

| Component (`component_id`) | Covers | Why it is critical |
|---|---|---|
| `auth-sessions` | `auth`, `tokens`, `refresh-tokens`, `sessions`, `cookies`, `lockout`, middleware, auth API routes | Identity and session takeover |
| `payments` | Paystack, payment state machine, reconciliation, money math, webhook replay protection, outbox, payout/contribution routes | Money movement |
| `circles` | Circle lifecycle, reputation, circle API routes | Contribution/payout rules |
| `stellar` | `stellar.ts`, `soroban.ts` | On-chain transactions |
| `server-platform` | `src/server`, rate limits, Redis, DB, cron routes | Platform guarantees |
| `server-services` | `src/server/services` | Service-layer business logic; enforced at ≥ 70% per directory |
| `lib` | `src/lib` | Shared utilities and helpers; enforced at ≥ 80% per directory |
| `ui` | `src/components`, `src/hooks` | User-facing behaviour |

The Rust contracts in `contracts/` are not measured by Jest/Codecov. They are owned through
CODEOWNERS and tested by `cargo test` plus the fuzzing described in `docs/contract-fuzzing.md`.
Their audit scope is in `docs/external-contract-audit.md`.

## Per-module coverage targets

Coverage is no longer reported only as a single aggregate number. `jest.config.js` enforces
thresholds per directory in addition to the global floor, so a low-coverage module cannot be
masked by high-coverage utility files:

| Directory | Lines | Functions | Branches | Statements |
|---|---|---|---|---|
| `src/server/services` | 70% | 70% | 70% | 70% |
| `src/lib` | 80% | 80% | 80% | 80% |
| Global (all other measured code) | 80% | 80% | 80% | 80% |

- **Generated files are excluded.** `coveragePathIgnorePatterns` in `jest.config.js` skips
  generated and build output (e.g. generated clients, compiled artifacts, `node_modules`), so
  those files neither count toward nor dilute a module's coverage.
- **Per-file breakdown in Codecov.** The CI workflow uploads the Jest coverage report to Codecov,
  which reports coverage per file and per component. A module with 0% coverage therefore shows up
  as a failing component/file rather than being hidden by the aggregate.
- **Ownership per module.** Each module above maps to a Codecov component and a CODEOWNERS rule.
  The owner of a module is responsible for keeping it above its threshold and for reviewing any
  change to its threshold or ignore patterns.

## Rules

- A component's project status is `target: auto` with a 2% threshold: coverage may not fall more than
  2 points below the base branch for that component. Patch minimum is 70% with a 2% threshold (drops > 2% fail CI).
- Per-directory thresholds in `jest.config.js` (`src/server/services` ≥ 70%, `src/lib` ≥ 80%) are
  enforced on every `npm test -- --coverage` run; a module below its target fails CI.
- Changes to `codecov.yml`, `jest.config.js` (including `coverageThreshold` and
  `coveragePathIgnorePatterns`) or `.github/CODEOWNERS` are themselves owner-reviewed.
- Do not lower a threshold to make a PR pass; add the missing tests or ask the owner for an exception
  in the PR description.

## Changing ownership

1. Add or edit the rule in `.github/CODEOWNERS` (owners must be `@user` or `@org/team`).
2. Add or edit the matching `paths` entry in the component in `codecov.yml`.
3. Run `npm test -- src/__tests__/coverage-ownership.test.ts`.

Currently every area is owned by the repository owner (`@joekeyz8`); replace with per-area teams as
maintainers are added. Enable "Require review from Code Owners" in branch protection
(`docs/branch-protection.md`) for the rules to be blocking rather than advisory.
