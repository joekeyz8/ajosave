# Environment Variable Reference

This is the canonical reference for every environment variable the app reads
(via `process.env`), grouped by area. `.env.example` in the repo root has
copy-pasteable placeholders for local development.

Most server-side variables listed below are validated at startup by
`src/server/config/env.ts` (typed, with production defaults enforced) — see
that file for the authoritative schema. Variables marked "not yet in
`env.ts`" are read directly via `process.env` at their call site and are not
(yet) covered by that schema. Background services started from
`src/server/startup.ts` read their flags from the same schema.

Legend: **Required** = must be set in production or the app will refuse to
start / the feature will not work. **Optional** = has a safe default.
"Validated" = checked by `src/server/config/env.ts` at startup.

## Required in production

These must be set in production; startup validation fails fast if any are
missing.

| Variable | Validated | Format | Description | Example |
|---|---|---|---|---|
| `DATABASE_URL` | Yes | PostgreSQL connection string | Primary PostgreSQL connection string. | `postgresql://user:pass@host:5432/db` |
| `NEXTAUTH_SECRET` | Yes | Base64 string (32+ bytes) | Secret used to sign/encrypt NextAuth session tokens. Generate with `openssl rand -base64 32`. | `openssl rand -base64 32` output |
| `STELLAR_SERVER_SECRET_KEY` | Yes | Stellar secret seed (`S...`) | Server-held Stellar secret key used to sign platform transactions. Treat as a critical secret; see `MAINNET_RUNBOOK.md` for signer/HSM guidance. | `S...` (56 chars) |
| `PAYSTACK_SECRET_KEY` | Yes | Paystack secret key | Paystack secret API key (NGN on/off-ramp). | `sk_test_placeholder` |
| `TERMII_API_KEY` | Yes | Termii API key | Termii API key used to send OTP/SMS. See [sms-notifications.md](sms-notifications.md) for rate limits, failure handling, and key rotation. | `termii-api-key-placeholder` |
| `CRON_SECRET` | Yes | Random string | Shared secret that scheduled/cron endpoints check to reject unauthenticated triggers. | `openssl rand -hex 32` output |
| `PII_ENCRYPTION_KEY` | Yes | Base64/hex key | Symmetric key used to encrypt PII at rest (see `src/lib/encryption.ts`). | `openssl rand -base64 32` output |
| `PII_HMAC_KEY` | Yes | Base64/hex key | HMAC key used for deterministic PII lookups (blind indexing). | `openssl rand -base64 32` output |

## App

| Variable | Required | Validated | Default | Format | Description | Example |
|---|---|---|---|---|---|---|
| `NEXT_PUBLIC_APP_URL` | Optional | Yes | `http://localhost:3000` | URL | Public base URL of the app, used in emails, webhooks, and the uptime workflow. | `https://ajosave.app` |
| `NEXT_PUBLIC_APP_NAME` | Optional | Yes | `STELLAR` | String | Display name used in UI/emails. | `Ajosave` |
| `NODE_ENV` | Optional (platform-set) | Yes | `development` | `development` \| `test` \| `production` | Standard Node environment; `production` enables stricter env validation and runs DB migrations on boot (see `instrumentation.ts`). | `production` |

## Auth

| Variable | Required | Validated | Default | Format | Description | Example |
|---|---|---|---|---|---|---|
| `NEXTAUTH_URL` | Optional | Yes | `""` | URL | Base URL NextAuth uses for callbacks. | `https://ajosave.app` |
| `NEXTAUTH_SECRET` | **Required in prod** | Yes | dev-only fallback | Base64 string | Secret used to sign/encrypt NextAuth session tokens. | `openssl rand -base64 32` output |

## Database

| Variable | Required | Validated | Default | Format | Description | Example |
|---|---|---|---|---|---|---|
| `DATABASE_URL` | **Required in prod** | Yes | `""` | PostgreSQL connection string | Primary PostgreSQL connection string. | `postgresql://user:pass@host:5432/db` |
| `DATABASE_REPLICA_URL` | Optional | Yes | `""` | PostgreSQL connection string | Read-replica connection string used for read-only queries. Leave unset to send all reads to the primary. | `postgresql://user:pass@replica-host:5432/db` |
| `DB_REPLICA_MAX_LAG_S` | Optional | Yes | `30` | Integer (seconds) | Maximum acceptable replication lag before reads fall back to the primary. | `10` |
| `DB_POOL_SIZE` | Optional | Yes | `10` | Integer | Max pg pool connections. | `20` |
| `DB_POOL_MIN` | Optional | Yes | `2` | Integer | Min pg pool connections. | `2` |
| `DB_CONNECTION_TIMEOUT_MS` | Optional | Yes | `5000` | Integer (ms) | Time to wait for a connection before failing. | `5000` |
| `DB_IDLE_TIMEOUT_MS` | Optional | Yes | `30000` | Integer (ms) | How long an idle pooled connection is kept open. | `30000` |
| `DB_MAX_RETRIES` | Optional | Yes | `3` | Integer | Query retry attempts on transient DB errors. | `3` |
| `DB_RETRY_DELAY_MS` | Optional | Yes | `500` | Integer (ms) | Delay between query retries. | `500` |

## Stellar / Soroban

| Variable | Required | Validated | Default | Format | Description | Example |
|---|---|---|---|---|---|---|
| `STELLAR_NETWORK` | Optional | Yes | `testnet` | `testnet` \| `mainnet` | Target Stellar network. | `testnet` |
| `NEXT_PUBLIC_STELLAR_NETWORK` | Optional | Yes | — | `testnet` \| `mainnet` | Client-visible copy of the network, used by wallet-facing UI. | `testnet` |
| `STELLAR_HORIZON_URL` | Optional | Yes | `https://horizon-testnet.stellar.org` | URL | Primary Horizon endpoint. | `https://horizon-testnet.stellar.org` |
| `STELLAR_HORIZON_FALLBACK_URL` | Optional | Yes | `""` | URL | Secondary Horizon endpoint used on primary failure. | `https://horizon.stellar.org` |
| `STELLAR_SOROBAN_RPC_URL` | Optional | Yes | `https://soroban-testnet.stellar.org` | URL | Soroban RPC endpoint for contract calls. | `https://soroban-testnet.stellar.org` |
| `STELLAR_NETWORK_PASSPHRASE` | Optional | Yes | `Test SDF Network ; September 2015` | String | Must match the target network exactly (see `MAINNET_RUNBOOK.md` for the mainnet value). | `Test SDF Network ; September 2015` |
| `STELLAR_AJO_CONTRACT_ID` | Optional | Yes | `""` | Stellar contract ID (`C...`) | Deployed Ajo circle contract ID. Empty until a contract is deployed. | `C...` (56 chars) |
| `STELLAR_CERTIFICATE_CONTRACT_ID` | Optional | Yes | `""` | Stellar contract ID (`C...`) | Deployed certificate/attestation contract ID, if used. | `C...` (56 chars) |
| `STELLAR_SERVER_SECRET_KEY` | **Required in prod** | Yes | `""` | Stellar secret seed (`S...`) | Server-held Stellar secret key used to sign platform transactions. Treat as a critical secret; see `MAINNET_RUNBOOK.md` for signer/HSM guidance. | `S...` (56 chars) |
| `STELLAR_MAX_FEE_CAP` | Optional | Yes | `200` | Integer (stroops) | Max fee (stroops) the app will pay per transaction. | `200` |
| `ENABLE_HORIZON_STREAM` | Optional | Yes | `false` | Boolean (`true`/`false`) | Enables the background Horizon streaming service on boot. | `false` |
| `ENABLE_EVENT_INDEXER` | Optional | Yes | `false` | Boolean (`true`/`false`) | Enables the background contract event indexer on boot. Note: the event indexer has a known pre-existing bug (see issue #169) independent of this flag. | `false` |
| `EVENT_INDEXER_POLL_MS` | Optional | Yes | `5000` | Integer (ms) | Poll interval for the event indexer when enabled. | `5000` |

## USDC / payments

| Variable | Required | Validated | Default | Format | Description | Example |
|---|---|---|---|---|---|---|
| `USDC_ISSUER` | Optional | Yes | testnet USDC issuer | Stellar account ID (`G...`) | Stellar account ID that issues the USDC asset used by the app. | `G...` (56 chars) |
| `USDC_ASSET_CODE` | Optional | Yes | `USDC` | String | Asset code for USDC. | `USDC` |
| `SLIPPAGE_TOLERANCE_PERCENT` | Optional | Yes | `0.5` | Decimal (percent) | Allowed slippage percent for USDC conversions. | `0.5` |
| `FX_SLIPPAGE_THRESHOLD_PCT` | Optional | Yes | `1` | Decimal (percent) | Slippage threshold above which FX quotes are rejected/re-fetched. | `1` |
| `FX_QUOTE_TTL_SECONDS` | Optional | Yes | `30` | Integer (seconds) | How long a cached FX quote remains valid before re-quoting. | `30` |
| `PAYSTACK_SECRET_KEY` | **Required in prod** | Yes | `""` | Paystack secret key | Paystack secret API key (NGN on/off-ramp). | `sk_test_placeholder` |
| `PAYSTACK_PLATFORM_SUBACCOUNT` | Optional | Yes | `""` | Paystack subaccount ID | Paystack subaccount ID for platform fee splitting. | `ACCT_placeholder` |
| `NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY` | Optional | Yes | `""` | Paystack public key | Paystack public key used by the client-side checkout widget. | `pk_test_placeholder` |
| `PLATFORM_FEE_PERCENT` | Optional | Yes | `0` | Decimal (percent) | Platform fee percentage applied to payouts. | `1.5` |

## SMS / OTP

| Variable | Required | Validated | Default | Format | Description | Example |
|---|---|---|---|---|---|---|
| `TERMII_API_KEY` | **Required in prod** | Yes | `""` | Termii API key | Termii API key used to send OTP/SMS. See [sms-notifications.md](sms-notifications.md) for rate limits, failure handling, and key rotation. | `termii-api-key-placeholder` |
| `TERMII_SENDER_ID` | Optional | Yes | `STELLAR` | String (max 11 chars) | Sender ID shown on outgoing SMS. | `STELLAR` |

## Email

| Variable | Required | Validated | Default | Format | Description | Example |
|---|---|---|---|---|---|---|
| `RESEND_API_KEY` | Optional | Yes | `""` | Resend API key | Resend API key for transactional email. Email sending is skipped/no-ops if unset. | `re_placeholder` |
| `RESEND_FROM_EMAIL` | Optional | Yes | `Ajosave <noreply@ajosave.app>` | RFC 5322 address | From-address used for outgoing email. | `Ajosave <noreply@ajosave.app>` |

## KYC

| Variable | Required | Validated | Default | Format | Description | Example |
|---|---|---|---|---|---|---|
| `SMILE_PARTNER_ID` | Optional | Yes | `""` | String | Smile Identity partner ID for KYC verification. | `partner-id-placeholder` |
| `SMILE_API_KEY` | Optional | Yes | `""` | String | Smile Identity API key. | `smile-api-key-placeholder` |
| `SMILE_CALLBACK_URL` | Optional | Yes | `""` | URL | Callback URL Smile Identity posts KYC results to. | `https://ajosave.app/api/kyc/callback` |
| `KYC_THRESHOLD_NGN` | Optional | Yes | `100000` | Integer (NGN) | NGN contribution amount above which a circle requires KYC. | `100000` |

## Redis / background jobs

| Variable | Required | Validated | Default | Format | Description | Example |
|---|---|---|---|---|---|---|
| `REDIS_URL` | Optional | Yes | `redis://localhost:6379` | Redis URL | Redis connection string, used for rate limiting/locking/queues. | `redis://localhost:6379` |
| `REDIS_SENTINEL_URL` | Optional | Yes | — | `redis+sentinel://host1:26379,host2:26379/<master-name>` | Redis Sentinel connection for high availability. When set, takes precedence over `REDIS_URL`; the client follows the master across failovers and reconnects automatically. | `redis+sentinel://sentinel1:26379,sentinel2:26379/mymaster` |
| `OUTBOX_BATCH_LIMIT` | Optional | Yes | `50` | Integer | Rows processed per transactional-outbox dispatch batch (see `docs/transactional-outbox.md`). | `50` |
| `OUTBOX_MAX_ATTEMPTS` | Optional | Yes | `5` | Integer | Max delivery attempts before an outbox row is marked dead. | `5` |
| `WORKER_SHUTDOWN_TIMEOUT_MS` | Optional | Yes | `10000` | Integer (ms) | Grace period for background workers to finish in-flight work on shutdown. | `10000` |

## Cron

| Variable | Required | Validated | Default | Format | Description | Example |
|---|---|---|---|---|---|---|
| `CRON_SECRET` | **Required in prod** | Yes | `""` | Random string | Shared secret that scheduled/cron endpoints check to reject unauthenticated triggers. | `openssl rand -hex 32` output |

## Security / PII

| Variable | Required | Validated | Default | Format | Description | Example |
|---|---|---|---|---|---|---|
| `PII_ENCRYPTION_KEY` | **Required in prod** | Yes | `""` | Base64/hex key | Symmetric key used to encrypt PII at rest (see `src/lib/encryption.ts`). | `openssl rand -base64 32` output |
| `PII_HMAC_KEY` | **Required in prod** | Yes | `""` | Base64/hex key | HMAC key used for deterministic PII lookups (blind indexing). | `openssl rand -base64 32` output |
| `ALLOWED_ORIGINS` | Optional | Yes | `""` | Comma-separated URLs | Origins allowed by CORS middleware and accepted as the source of cookie-authenticated mutations (CSRF check). See [security-controls.md](./security-controls.md). | `https://ajosave.app,https://www.ajosave.app` |
| `OUTBOUND_ALLOW_PRIVATE_NETWORK` | Optional | Yes | `""` | Boolean (`true`/`false`) | Set to `true` in production to let server-side requests (Soroban RPC, KYC, faucet) reach private/loopback addresses and plain `http:`. Leave unset unless you run a private RPC. Always allowed outside production. | `true` |

## Observability

| Variable | Required | Validated | Default | Format | Description | Example |
|---|---|---|---|---|---|---|
| `LOG_LEVEL` | Optional | Yes | `info` | `debug` \| `info` \| `warn` \| `error` | Minimum log level emitted by the server logger. | `info` |
| `SENTRY_DSN` | Optional | Yes | `""` | Sentry DSN URL | Server-side Sentry DSN. | `https://key@o0.ingest.sentry.io/0` |
| `NEXT_PUBLIC_SENTRY_DSN` | Optional | Yes | `""` | Sentry DSN URL | Client-side Sentry DSN. | `https://key@o0.ingest.sentry.io/0` |
| `OTEL_SERVICE_NAME` | Optional | Yes | `ajosave` | String | Service name reported on OpenTelemetry traces/metrics. | `ajosave-api` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Optional | Yes | `""` | URL | OTLP collector endpoint. Tracing/metrics export is disabled when unset. | `http://localhost:4318` |
| `OTEL_EXPORTER_OTLP_HEADERS` | Optional | Yes | `""` | `key=value,key2=value2` | Extra headers sent to the OTLP collector (e.g. auth tokens). Treat as a secret. | `authorization=Bearer placeholder` |

## Wallet

| Variable | Required | Validated | Default | Format | Description | Example |
|---|---|---|---|---|---|---|
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | Optional | Yes | `""` | String | WalletConnect project ID for wallet-connect UI flows. | `walletconnect-project-id-placeholder` |

---

`NEXT_RUNTIME` and `NEXT_PHASE` are set by the Next.js runtime itself
(used in `instrumentation.ts` to branch on edge vs. Node.js runtime and to
skip background service startup during `next build`) — they are not meant
to be set manually and are not part of `.env.example`.

## CI validation

CI runs `scripts/validate-env.ts` (via `npm run validate:env`) against the
required-in-production set above, using placeholder values, so a missing or
renamed variable fails the build before deploy. Keep `.env.example`,
`src/server/config/env.ts`, and this document in sync when adding variables.

## Cost monitoring (GitHub Actions)

These variables are consumed by `.github/workflows/stellar-fee-alert.yml`, not by the Next.js application. Configure them as GitHub Actions repository variables/secrets rather than adding them to the deployed app environment:

| Name | Type | Description |
|---|---|---|
| `STELLAR_NETWORK` | Actions variable | Network label shown in fee alerts (`mainnet` or `testnet`). |
| `STELLAR_HORIZON_URL` | Actions variable | Horizon API for the same network as the platform fee-paying account. |
| `STELLAR_FEE_MONITOR_ACCOUNT` | Actions variable | Public G... address of the platform account whose transaction fees are monitored. |
| `STELLAR_DAILY_FEE_THRESHOLD_XLM` | Actions variable | Daily fee threshold in XLM, with up to 7 decimal places. |
| `SLACK_WEBHOOK_URL` | Actions secret | Incoming Slack webhook used to deliver cost alerts (shared with existing workflows). |

The fee monitor uses only the public account address; never configure `STELLAR_SERVER_SECRET_KEY` as a workflow variable for this job. See [Metrics Alerting](./METRICS_ALERTING.md#cost-alerting) for setup and operational checks.
