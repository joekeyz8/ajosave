# Database Migrations

> **Setting up a local database?** See [docs/LOCAL_DATABASE.md](./LOCAL_DATABASE.md) first —
> the `npm run migrate` workflow described below is not currently wired up
> (missing `node-pg-migrate` dependency and package.json scripts); that doc
> explains the honest current state and the reliable local workaround.

Ajosave uses [node-pg-migrate](https://salsita.github.io/node-pg-migrate/) for schema migrations.  
Migration files live in `migrations/` and are TypeScript files with `up` and `down` exports.

---

## Running Migrations

```bash
# Apply all pending migrations
npm run migrate

# Roll back the most recent migration
npm run migrate:down

# Roll back the last N migrations
npm run migrate -- --rollback 3

# Create a new migration file
npm run migrate:create -- --name add-users-kyc-column
```

`DATABASE_URL` must be set in your environment (see `.env.example`).

---

## How Migrations Run Automatically

| Environment | Mechanism |
|-------------|-----------|
| Docker / self-hosted | `CMD` in `Dockerfile` runs `migrate up` before `next start` |
| Vercel | `instrumentation.ts` `register()` runs `migrate up` on first server boot (production only) |
| CI | `migrate-ci` job in `.github/workflows/ci.yml` runs `up` then `down` on every push |

---

## Rollback Procedure

`migrate:down` rolls back **one migration at a time** (the most recently applied).
`npm run migrate -- --rollback N` reverts the last `N` applied migrations in reverse order
(`--rollback` with no number reverts one). Every migration file must export both `up` and `down`.

CI (`migration-tests` job) applies all migrations to a test database, rolls back the last 3
and re-applies them, so a broken `down` fails the build.

### Step-by-step rollback in production

1. **Take a backup first** (see [docs/backup.md](./backup.md)):
   ```bash
   ./scripts/pg_backup.sh
   ```

2. Roll back one step:
   ```bash
   DATABASE_URL=<prod-url> npm run migrate:down
   ```

3. Verify the schema is in the expected state:
   ```bash
   psql $DATABASE_URL -c "SELECT id, name, run_on FROM pgmigrations ORDER BY run_on DESC LIMIT 5;"
   ```

4. If multiple steps are needed, roll back several at once:
   ```bash
   DATABASE_URL=<prod-url> npm run migrate -- --rollback <N>
   ```

5. Deploy the previous application version.

> **Never** run `migrate:down` in production without a backup. The `down` function for each migration is the authoritative rollback — keep it accurate when writing new migrations.

---

## Writing a New Migration

```bash
npm run migrate:create -- --name describe-your-change
# → migrations/<timestamp>_describe-your-change.ts
```

Every migration file must export both `up` and `down`:

```ts
import { MigrationBuilder } from "node-pg-migrate";

export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.addColumn("users", {
    kyc_verified: { type: "boolean", notNull: true, default: false },
  });
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.dropColumn("users", "kyc_verified");
}
```

Rules:
- Always implement `down` — CI validates it on every PR.
- Never edit an already-applied migration; create a new one instead.
- Keep migrations small and focused on one change.

---

## Migration State

Applied migrations are tracked in the `pgmigrations` table:

```sql
SELECT id, name, run_on FROM pgmigrations ORDER BY run_on;
```

---

## Schema Drift Detection

Manual DDL changes applied directly to a live database (via `psql`, a GUI client, or a
one-off script) cause the live schema to diverge from what the migration files produce.
Schema drift detection catches these discrepancies before they break a deploy or a
migration run.

### The weekly CI job

A scheduled GitHub Actions workflow (`.github/workflows/schema-drift.yml`) runs **every
Monday at 06:00 UTC** and can also be triggered manually via `workflow_dispatch`.

Each run:

1. Spins up a throwaway Postgres instance and applies **all** migrations from
   `migrations/` with `migrate up` — this is the *expected* schema.
2. Dumps the schema of the **staging** database (`STAGING_DATABASE_URL` secret) using
   `pg_dump --schema-only --no-owner --no-privileges` — this is the *actual* schema.
3. Normalises both dumps (strips comments, `SET` statements, `pgmigrations` bookkeeping
   and volatile ordering) and diffs them.
4. Writes the diff to `schema-drift-report.txt` and uploads it as a workflow artifact
   (retained for 30 days).

### What counts as drift

Any difference between the migration-generated schema and the staging schema is drift,
including:

- **Added columns / tables / indexes / constraints** that exist in staging but not in
  the migrations (manual `ALTER TABLE ... ADD COLUMN`, `CREATE INDEX`, etc.).
- **Removed columns / tables / indexes / constraints** that the migrations create but
  that are missing from staging (manual `DROP ...`).
- **Modified definitions** — changed column types, nullability, defaults, constraint
  definitions, or index definitions.

The `pgmigrations` table itself is excluded from the comparison, as are row-level data
differences (the job compares schema only).

### Alerting

- If the diff is **empty**, the job succeeds silently.
- If the diff is **non-empty**, the job fails and posts the diff report to the
  `#db-alerts` Slack channel via an incoming webhook (`SLACK_DB_ALERTS_WEBHOOK_URL`
  secret). The message includes the run URL, a summary count of drifted objects, and the
  first ~40 lines of the diff; the full report is linked as a workflow artifact.
- If the job cannot reach staging or the webhook is unconfigured, the job fails loudly
  rather than passing silently.

### Ownership and remediation

- **Owner:** the on-call engineer for the week the alert fires, with the author of the
  offending manual change (if identifiable) responsible for the fix.
- **Target:** drift is triaged within **2 business days** of the alert.

Remediation steps:

1. Open the Slack alert and download `schema-drift-report.txt` from the workflow run.
2. Identify each drifted object and determine whether the change was intentional.
3. **If intentional:** write a new migration that reproduces the change (see
   [Writing a New Migration](#writing-a-new-migration)), apply it through the normal
   pipeline, and — if the manual change is already live in staging — reconcile staging
   so it matches the migration output.
4. **If accidental:** revert the manual change in staging (or restore from backup, see
   [docs/backup.md](./backup.md)) so staging matches the migrations again.
5. Re-run the workflow via `workflow_dispatch` to confirm the diff is empty.

### Policy: all schema changes go through migrations

**No schema change may be applied directly to any shared database** (staging or
production). Every change — including "quick fixes", index additions, and constraint
tweaks — must be expressed as a migration file in `migrations/` with a matching `down`
function, reviewed and merged through the normal PR process. Emergency changes made
under incident pressure must be back-filled with a migration within 24 hours; the weekly
drift job exists to catch anything that slips through.
