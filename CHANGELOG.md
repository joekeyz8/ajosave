# Changelog

All notable changes to Ajosave are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Admin dashboard (`/admin`) with circle, user and payout oversight, role-gated access and audit logging
- Certificate system: verifiable completion certificates issued on circle payout, with public verification endpoint and downloadable PDF
- Referral program with fraud hardening: self-referral and duplicate-account detection, device/IP velocity checks, delayed reward release and clawback on reversal
- Payout randomisation: payout order is shuffled on-chain at circle start to reduce collusion and front-running
- Multisig admin: contract admin operations (upgrade, parameter changes) require M-of-N approval from configured admin signers
- Dispute resolution flow: members can open a dispute against a missed contribution, with evidence submission and admin adjudication
- Waitlist: users can join a waitlist for full circles and are promoted automatically when a seat opens
- Onboarding flow: guided first-run checklist covering phone verification, wallet setup and joining a first circle
- Dark mode with system-preference detection and persisted user override

### Security

- CSRF: cookie-authenticated `POST`/`PUT`/`PATCH`/`DELETE` requests to `/api/*` must now come from an allowed origin (`Origin`, `Referer` or `Sec-Fetch-Site`), else `403`; bearer-token, cookie-less, webhook and NextAuth built-in requests are unaffected (#104)
- SSRF: outbound requests to Soroban RPC, the KYC provider and the faucet go through `safeFetch`, which blocks private/loopback/link-local/metadata destinations, non-HTTPS schemes, embedded credentials and redirects (#105)
- OTP: per-phone resend cooldown (60 s), per-phone daily cap (10) and per-IP hourly cap (20) on send, `429` with `Retry-After`; OTPs now use `crypto.randomInt` and constant-time comparison (#109)
- Exports: both CSV exports now stream through the hardened helper (no-store headers, formula-injection guard, row cap) and deleted accounts export nothing; account deletion also revokes sessions and purges phone-keyed Redis state (#110)

### Fixed

- Payout submission no longer double-submits when the Soroban RPC response is slow; submissions are idempotent per circle round
- Contribution history pagination no longer skips records when new contributions arrive mid-scroll
- Referral rewards are no longer credited twice when a referred user completes multiple circles

### Changed

- **Breaking:** `POST /api/circles/:id/join` now returns `409` when the circle is full and the user is placed on the waitlist instead of silently failing
- **Breaking:** admin endpoints under `/api/admin/*` require the `admin` role claim in the session; previously any authenticated user could read aggregate stats

## [0.2.0] - 2026-05-22

### Added

- Admin dashboard with role-based access control and audit trail
- Verifiable completion certificates with public verification page
- Referral program with fraud detection and delayed reward release
- Randomised payout ordering on circle start
- Multisig admin for contract upgrades and parameter changes
- Dispute resolution workflow with evidence upload and admin adjudication
- Circle waitlist with automatic promotion
- Guided onboarding checklist
- Dark mode

### Security

- CSRF origin enforcement on cookie-authenticated mutating API requests (#104)
- SSRF-hardened outbound fetches via `safeFetch` (#105)
- OTP rate limiting and constant-time comparison (#109)
- Hardened streaming CSV exports and full account-deletion cleanup (#110)

## [0.1.0] - 2026-04-24

### Added

- Soroban smart contract (`contracts/ajo/`) implementing the full Ajo circle lifecycle: `initialize`, `join`, `contribute`, `payout`, `upgrade`
- On-chain events for all state transitions: `initialized`, `started`, `joined`, `contributed`, `payout`, `completed`, `defaulted`, `upgraded`
- OTP phone authentication via Termii SMS and NextAuth session management
- JWT session expiry and secure cookie handling
- Circle creation, browse, and join flows (Next.js 14 App Router)
- Dashboard for tracking a user's active circles and contribution history
- Paystack NGN on-ramp for fiat contributions
- PostgreSQL persistence for circle records and payout state
- Redis-backed rate limiting and caching
- Soroban payout integration — server-side signing and submission to Stellar network
- Docker and docker-compose configuration for local development
- Vercel deployment configuration (`vercel.json`)
- CI pipeline (GitHub Actions): lint, type-check, Prettier format check, unit tests with Codecov, Next.js build, Soroban contract tests, and automatic testnet contract deployment on merge to `main`
- Automated PostgreSQL backup workflow
- Branch protection and PR validation checks via GitHub Actions
- HTTPS/HSTS and Content Security Policy (CSP) response headers
- SQL injection prevention via parameterised queries
- Sentry APM integration for client, server, and edge runtimes
- Health check endpoint (`/api/health`)
- `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, and `SECURITY.md`

### Infrastructure

- Stellar Testnet contract deployment: `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`

[Unreleased]: https://github.com/JosephOnuh/ajosave/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/JosephOnuh/ajosave/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/JosephOnuh/ajosave/releases/tag/v0.1.0
