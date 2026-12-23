# 0003 — Use PostgreSQL over a NoSQL store

- **Status:** Accepted
- **Date:** 2025-01-15
- **Deciders:** Core engineering team
- **Related:** [0001 — Use Stellar/Soroban over Ethereum](./0001-stellar-soroban-over-ethereum.md), [0002 — Use Paystack for NGN payments](./0002-paystack-for-ngn-payments.md)

## Context

The platform manages savings circles (ROSCAs) and their financial activity. The core entities are highly relational:

- **Circles** have many **members**, a fixed contribution amount, a payout order, and a lifecycle (open, active, completed).
- **Members** belong to circles and are tied to a user account.
- **Contributions** are per-member, per-cycle payments that must be recorded exactly once.
- **Payouts** are per-cycle disbursements to a single recipient, and must reconcile against the contributions collected in that cycle.

Several requirements push toward a relational model with strong guarantees:

1. **Transactional integrity.** Recording a contribution, updating the circle's cycle state, and scheduling a payout must happen atomically. A partial write (e.g. a contribution recorded but no cycle update) would corrupt the ledger and break reconciliation. PostgreSQL's ACID transactions with `SERIALIZABLE`/`REPEATABLE READ` isolation give us this out of the box.
2. **Unique constraints.** A member must not be able to contribute twice for the same cycle, and a cycle must not pay out twice. These are naturally expressed as unique constraints (`(circle_id, member_id, cycle)` on contributions, `(circle_id, cycle)` on payouts) enforced by the database rather than by application code that can race.
3. **Referential integrity.** Contributions and payouts must always reference an existing circle and member. Foreign keys prevent orphaned financial records.
4. **Reporting queries.** Operators need aggregate views: total collected per circle, outstanding contributions per member, payout history, and reconciliation reports. These are straightforward joins and aggregations in SQL, and can be served efficiently with indexes.
5. **Team familiarity and tooling.** The team already knows SQL, and the ecosystem (migrations, ORMs, backup/restore, managed hosting) is mature.

A document store (e.g. MongoDB) would require re-implementing uniqueness, referential integrity, and multi-document transactions in application code, and would make the reporting queries significantly more complex. The flexibility of a schemaless store is not a benefit here — the domain model is well understood and changes deliberately.

## Decision

Use **PostgreSQL** as the primary datastore for all application data.

- The schema is versioned in [`docs/schema.sql`](../schema.sql) and applied through migrations.
- Financial invariants (uniqueness of contributions per cycle, uniqueness of payouts per cycle, foreign keys) are enforced at the database level, not only in application code.
- Multi-step financial operations run inside a single database transaction.
- Connections are managed through a pool (see the connection-pooling notes below) to keep the number of backend connections bounded.

## Consequences

### Positive

- Strong consistency and ACID transactions for financial operations.
- Database-enforced uniqueness and referential integrity, eliminating whole classes of race conditions and orphaned records.
- Reporting and reconciliation queries are simple SQL joins/aggregations.
- Mature migration tooling and managed hosting options.

### Negative / trade-offs

- **Migrations are required.** Every schema change must ship as a migration and be applied in order across environments. Schema changes need care to remain backwards compatible during rolling deploys.
- **Connection pooling is necessary.** PostgreSQL uses one backend process per connection, so the application must use a connection pool (and, in serverless or horizontally scaled deployments, a pooler such as PgBouncer) to avoid exhausting connections.
- **Schema lives in `docs/schema.sql`.** The canonical schema is documented in [`docs/schema.sql`](../schema.sql); it must be kept in sync with migrations, and reviewers should check that changes to one are reflected in the other.
- Less flexible for ad-hoc, rapidly changing document shapes — new fields require a migration rather than just writing a new key.

## Alternatives considered

- **MongoDB / document store.** Rejected: would require application-level enforcement of uniqueness and referential integrity, multi-document transactions add complexity, and reporting queries would be harder to express and optimize.
- **SQLite.** Rejected for production: single-writer limitations and weaker concurrency for a multi-user financial workload. (Acceptable for local development and tests.)
- **MySQL.** Viable, but PostgreSQL was preferred for its stronger transaction isolation options, richer constraint support (e.g. partial unique indexes, `CHECK` constraints, exclusion constraints), and JSONB support for occasional semi-structured fields.