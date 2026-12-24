# API Deprecation Policy

This document describes the process for deprecating and removing public API endpoints. It applies to every endpoint exposed under `/api/`.

1. **Announce** — add an entry to `DEPRECATIONS` in `src/lib/deprecation.ts` and to `CHANGELOG.md` (see step 6).
2. **Notice period** — the sunset date must be at least **90 days** after the deprecation date (`validateDeprecation` enforces this).
3. **Signalling** — while deprecated, responses carry `Deprecation`, `Sunset` (RFC 8594) and, when a replacement exists, `Link: <…>; rel="successor-version"` headers.
4. **Removal** — after the sunset date the endpoint returns `410 Gone` with error code `GONE`.
5. **Observability** — every call to a deprecated or sunset endpoint is logged so owners can track remaining consumers before removal.
6. **Changelog** — every API-breaking change must be recorded in `CHANGELOG.md` under a section for the affected API version, with breaking changes clearly marked (e.g. a `**BREAKING**` label). Deprecations are listed in the same section as the version in which they are announced, and the eventual removal is listed under the version in which the endpoint is removed.
7. **Consumer notification** — when a deprecation is announced, send a deprecation warning email to all known API consumers using the email helper in `src/lib/deprecation-email.ts`. The email must include the endpoint, the deprecation date, the sunset date, and the replacement (if any).