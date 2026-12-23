# ADR 0004: Next.js 14 (App Router) with TypeScript and a Server Services Layer

- **Status:** Accepted
- **Date:** 2025-01-15
- **Deciders:** Core engineering team
- **Technical story:** #540

## Context

The platform needs a web frontend and a backend API that together support:

- Server-side rendering (SSR) for SEO-sensitive pages and fast first paint on low-bandwidth connections.
- A single deployable artifact so that a small team can ship frontend and backend changes together without coordinating multiple release pipelines.
- Typed contracts between the browser, the API, and the database so that schema and payload changes are caught at compile time rather than in production.
- A clear place to put business logic (payments, Stellar/Soroban interactions, order processing) that is not tied to React components and can be unit tested in isolation.
- Incremental adoption of server-side data fetching without maintaining a separate Express/NestJS service.

The team already has strong TypeScript experience, and the existing codebase is TypeScript end to end.

## Decision

We will build the application as a **single Next.js 14 application using the App Router**, written in **TypeScript** in strict mode, with a **server services layer** (`src/services/*`) that encapsulates all business logic and external integrations.

Specifically:

1. **Next.js 14 with the App Router** is the application framework. Route handlers under `app/api/**` provide the HTTP API; React Server Components and server-side rendering provide the UI.
2. **TypeScript** is used everywhere (frontend, route handlers, services, scripts) with `strict: true`. Shared domain types live in a common module and are imported by both client and server code.
3. **A server services layer** holds business logic. Route handlers and Server Components are thin: they parse and validate input, call a service, and shape the response. Services own database access, payment provider calls, and Stellar/Soroban interactions.
4. **Validation at the boundary.** Request payloads are validated (e.g. with a schema validator) before reaching services, and services return typed results rather than throwing raw provider errors.
5. **Environment variables are split by scope.** Server-only secrets are read exclusively in server code; only variables prefixed for client exposure are available in the browser bundle.

## Consequences

### Positive

- **One deployable.** Frontend, API, and background-triggered logic ship together, simplifying CI/CD and local development.
- **SSR and streaming out of the box.** Pages that need SEO or fast initial render can be server-rendered without a separate frontend server.
- **Typed contracts end to end.** Shared TypeScript types reduce integration bugs between UI, API, and services.
- **Testable business logic.** Because services are plain TypeScript modules, they can be unit tested without spinning up HTTP or React.
- **Colocated API.** Route handlers live next to the app, so API and UI changes are reviewed in the same pull request.

### Negative / Trade-offs

- **Framework coupling.** Routing, data fetching, caching, and build behavior are tied to Next.js conventions. Migrating away from Next.js later would be a significant effort, particularly for Server Components and route handlers.
- **Server/client boundary is easy to get wrong.** Code that imports server-only modules (database clients, secrets) can accidentally be pulled into a client bundle. We mitigate this with lint rules, the `server-only` marker package, and code review.
- **Environment variable split is a footgun.** Only variables explicitly exposed to the client are available in browser code; a missing prefix produces `undefined` at runtime rather than a build error. We document the naming convention and validate required variables at startup.
- **Vercel-oriented defaults.** Some Next.js features (ISR, image optimization, edge runtime) assume a Vercel-like host. Where we rely on them, we keep an escape hatch so the app can run in a container.
- **Long-lived server processes are not the model.** Work that must outlive a request (e.g. retrying a payment webhook) belongs in a queue or scheduled job, not in a route handler.

## Alternatives Considered

- **Separate SPA (React/Vite) + standalone API (Express/NestJS).** More explicit separation and independent scaling, but two deployables, duplicated type definitions, and more infrastructure for a small team.
- **Remix / React Router framework mode.** Comparable SSR story, but a smaller ecosystem and less familiarity on the team.
- **Server-rendered templates (e.g. Django, Rails) with a thin JS layer.** Strong backend conventions, but abandons the team's TypeScript investment and typed client/server contracts.

## References

- [Next.js App Router documentation](https://nextjs.org/docs/app)
- [ADR 0001: Use Stellar/Soroban for on-chain payments](0001-stellar-soroban-over-ethereum.md)
- [ADR 0002: Use Paystack for NGN payments](0002-paystack-for-ngn-payments.md)
- [ADR 0003: Use PostgreSQL as the primary datastore](0003-postgresql-over-nosql.md)