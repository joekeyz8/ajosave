# Backend Local Setup

Run the full Ajosave backend stack on your machine: PostgreSQL, Redis, the
Next.js API, Paystack webhooks (via ngrok), and a funded Stellar testnet
account. This is the setup guide for backend work. For the PR workflow, see
[FIRST_PR_GUIDE.md](FIRST_PR_GUIDE.md). For what each variable means, see
[environment-variables.md](environment-variables.md).

Expect 30–60 minutes the first time. Most of it is Docker pulling images and
getting Paystack and Stellar keys.

---

## 1. Prerequisites

| Tool | Version | Check |
|---|---|---|
| Node.js | 20.x or 22.x | `node -v` |
| npm | 10+ | `npm -v` |
| Docker Desktop | latest (or native Postgres 15+ and Redis 7+) | `docker -v` |
| ngrok | v3 | `ngrok version` |
| Stellar CLI | optional, for key generation | `stellar --version` |

Install ngrok with `brew install ngrok` (macOS) and add your authtoken once
from your ngrok dashboard: `ngrok config add-authtoken <TOKEN>`. Keep the
token in your shell or in ngrok's own config, not in the repo.

---

## 2. Clone and install

```bash
git clone https://github.com/<YOUR_USERNAME>/ajosave.git
cd ajosave
npm install        # also installs husky commit hooks via "prepare"
```

Expected end of output (exact wording varies by npm version):

```text
added 1234 packages in 45s
```

If `npm install` fails on a native module, confirm your Node version with
`node -v` before anything else.

---

## 3. Configure `.env.local`

```bash
cp .env.example .env.local
```

`.env.local` is gitignored. Never commit it, and never paste its contents
into an issue or PR.

Generate the secrets the app requires:

```bash
openssl rand -hex 32   # use one value each for NEXTAUTH_SECRET, CRON_SECRET,
openssl rand -hex 32   # PII_ENCRYPTION_KEY, PII_HMAC_KEY
```

Set these for local development:

```bash
NEXTAUTH_URL=http://localhost:3000
NEXT_PUBLIC_APP_URL=http://localhost:3000
NEXTAUTH_SECRET=<generated>
CRON_SECRET=<generated>
PII_ENCRYPTION_KEY=<generated>
PII_HMAC_KEY=<generated>

DATABASE_URL=postgresql://ajosave:ajosave@localhost:5432/ajosave
REDIS_URL=redis://localhost:6379

STELLAR_NETWORK=testnet
NEXT_PUBLIC_STELLAR_NETWORK=testnet
STELLAR_HORIZON_URL=https://horizon-testnet.stellar.org
STELLAR_SOROBAN_RPC_URL=https://soroban-testnet.stellar.org
STELLAR_NETWORK_PASSPHRASE="Test SDF Network ; September 2015"

PAYSTACK_SECRET_KEY=<your Paystack test secret key>
NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY=<your Paystack test public key>
```

Notes:

- **Use test keys only.** Paystack keys start with `sk_test_` and `pk_test_`.
  Stellar must stay on `testnet`.
- `STELLAR_SERVER_SECRET_KEY` and `STELLAR_AJO_CONTRACT_ID` are needed only
  for the code paths that sign transactions or call the contract. Leave them
  as placeholders if your change doesn't touch those paths.
- Leave `ENABLE_HORIZON_STREAM` and `ENABLE_EVENT_INDEXER` as `false` unless
  your work needs them. They add background polling.
- Optional services (Termii, Resend, Smile, Sentry) can stay empty for
  local work. Features that call them will fail or skip, and that is
  expected.

---

## 4. Start PostgreSQL and Redis

**Option A: Docker (recommended).** From the repo root:

```bash
docker compose up -d postgres redis
docker compose ps
```

Expected output:

```text
NAME                 IMAGE              STATUS                   PORTS
ajosave-postgres-1   postgres:16-alpine Up 10 seconds (healthy)  0.0.0.0:5432->5432/tcp
ajosave-redis-1      redis:7-alpine     Up 10 seconds (healthy)  0.0.0.0:6379->6379/tcp
```

Both must say `(healthy)`. If they show `starting`, wait 10 seconds and check
again.

Older Docker installs use `docker-compose` (hyphenated). Both forms work with
the v2 plugin.

**Option B: native installs.** Run Postgres 15+ and Redis 7+ yourself and
point `DATABASE_URL` and `REDIS_URL` at them. Nothing else in this guide
changes.

Quick connectivity checks:

```bash
psql "postgresql://ajosave:ajosave@localhost:5432/ajosave" -c "select 1;"
redis-cli -u redis://localhost:6379 ping    # PONG
```

---

## 5. Load the database schema

Migrations are not runnable yet. `npm run migrate` is wired in `package.json`
but its dependencies are missing, so use the schema snapshot instead:

```bash
psql "$DATABASE_URL" -f docs/schema.sql
psql "$DATABASE_URL" -c "\dt"
```

You should see tables including `circles`, `members`, `contributions`,
`payouts`, and `users`. Details and the known migration gap are in
[LOCAL_DATABASE.md](LOCAL_DATABASE.md). If your change adds or alters a table,
update `docs/schema.sql` by hand as well as adding a migration file.

To reset your local database, drop and recreate it, then load the schema
again:

```bash
docker compose down -v      # deletes local Postgres and Redis data
docker compose up -d postgres redis
psql "$DATABASE_URL" -f docs/schema.sql
```

---

## 6. Start the dev server

```bash
npm run dev
```

Expected output:

```text
  ▲ Next.js 16.x
  - Local:        http://localhost:3000
```

Check the health endpoint from a second terminal:

```bash
curl -s http://localhost:3000/api/health
```

A healthy response is JSON with an overall status. Check the database and
Redis entries too. If the `db` or `redis` entry reports an error, go back to
step 4.

Port 3000 busy? Run `npm run dev -- -p 3001` and update `NEXTAUTH_URL` and
`NEXT_PUBLIC_APP_URL` to match.

---

## 7. Forward Paystack webhooks with ngrok

Paystack cannot reach `localhost`. It needs a public HTTPS URL. ngrok gives
you one.

Terminal 3:

```bash
ngrok http 3000
```

Expected output:

```text
Forwarding   https://<random-id>.ngrok-free.app -> http://localhost:3000
```

Then:

1. Open the Paystack dashboard, in **test mode**, under
   **Settings → API Keys & Webhooks**.
2. Set **Webhook URL** to
   `https://<random-id>.ngrok-free.app/api/webhooks/paystack`.
3. Save.

The route is `src/app/api/webhooks/paystack/route.ts`. It reads the
`x-paystack-signature` header and rejects requests whose signature doesn't
verify. Every Paystack request you trigger from the dashboard must therefore
be signed with your test secret key, which is what you configured in step 3.

Check that delivery works:

1. In the Paystack dashboard, open the webhook log and click **Resend** on
   any event.
2. In the ngrok window, you should see a `POST /api/webhooks/paystack` line.
3. The response should be `200`. A `401` means the signature check failed.
   Re-check that `PAYSTACK_SECRET_KEY` in `.env.local` is the test secret key
   and that you restarted `npm run dev` after editing it.

The free ngrok URL changes each time you restart ngrok. Update the Paystack
webhook URL each time you do.

---

## 8. Fund a Stellar testnet account

The app signs testnet transactions with `STELLAR_SERVER_SECRET_KEY`. That
account must exist and be funded on testnet first.

**Generate a testnet keypair** (Stellar CLI):

```bash
stellar keys generate ajosave-dev --network testnet
stellar keys address ajosave-dev     # prints the public key (starts with G)
stellar keys show ajosave-dev        # prints the secret key (starts with S)
```

Check `stellar keys generate --help` if your CLI version uses different
flags. Put the **secret** key (starts with `S`) into
`STELLAR_SERVER_SECRET_KEY` in `.env.local`. Never commit it.

**Fund it with Friendbot** (testnet only). Replace `<G_PUBLIC_KEY>`:

```bash
curl -s "https://friendbot.stellar.org?addr=<G_PUBLIC_KEY>" | head -c 300
```

A successful response is a JSON transaction result. Confirm the balance on
Horizon:

```bash
curl -s "https://horizon-testnet.stellar.org/accounts/<G_PUBLIC_KEY>" \
  | grep -o '"balance":"[0-9.]*"' | head -1
```

Expected output: `"balance":"10000.0000000"`. Friendbot funds a fixed
amount of test XLM, so the exact value may differ.

If you get `404 Account not found` from Horizon, the account was never
created or was created on the wrong network. Re-run Friendbot and check
`STELLAR_NETWORK`.

USDC is a separate asset. A testnet account must add a USDC trust line
before it can hold USDC. See [STELLAR_INTEGRATION.md](STELLAR_INTEGRATION.md)
for the trust line code and the `USDC_ISSUER` setting.

---

## 9. Run the checks

Run these before you push. The full list and their meaning are in
[FIRST_PR_GUIDE.md](FIRST_PR_GUIDE.md) step 7.

```bash
npm run lint
npm run type-check
npm run format:check
npm test
```

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `password authentication failed` from `psql` or the app | The Postgres volume was created with other credentials. Run `docker compose down -v`, then `docker compose up -d postgres redis`, then load the schema again. |
| `ECONNREFUSED 127.0.0.1:5432` | Postgres is not running. Run `docker compose ps` and check that it says `(healthy)`. |
| `ECONNREFUSED 127.0.0.1:6379` | Redis is not running. Same check as above. |
| Health check reports DB or Redis down, but containers are healthy | Your `.env.local` URLs don't match the ports in `docker-compose.yml`. Check `DATABASE_URL` and `REDIS_URL`. |
| Paystack webhook returns `401` | The signature doesn't match. Use the test secret key in `PAYSTACK_SECRET_KEY`, and restart `npm run dev` after changing it. |
| Paystack can't reach the webhook | ngrok URL changed, or ngrok isn't running. Update the webhook URL in the Paystack dashboard. |
| Friendbot returns an error or times out | Testnet may be slow. Wait a minute and retry. Use the Stellar Laboratory faucet as a fallback. |
| `Account not found` on Horizon | Friendbot funding didn't run, or it ran on a different network. Re-fund and check `STELLAR_NETWORK`. |
| `docker compose` not found | Install Docker Desktop, or use `docker-compose` if you have the standalone binary. |
| `npm run migrate` fails | Expected. Use `docs/schema.sql` (step 5). |

---

## Done when

- `npm run dev` serves `http://localhost:3000`
- `/api/health` responds, with the DB and Redis entries healthy
- A resent Paystack test webhook returns `200` through ngrok
- Your Stellar test account shows a funded balance on Horizon
- `npm run lint`, `npm run type-check`, and `npm run format:check` pass
