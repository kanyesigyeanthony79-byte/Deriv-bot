# Telegram Worker migration baseline

Captured: 2026-12-23
Source: deployed Cloudflare Worker `deriv-telegram-alerts`
Archived source: [deriv-telegram-alerts.live.js](./deriv-telegram-alerts.live.js)

## Purpose

This is a version-controlled snapshot of the deployed Worker source before any Telegram delivery migration. It is a baseline for audit and regression testing, not a replacement deployment.

## Runtime configuration observed

- Compatibility date: `2026-11-16`
- Usage model: `standard`
- Durable Object binding: `EXECUTION_QUEUE` -> class `ExecutionQueue`
- Plain-text feature flags observed:
  - `R10_EMERGENCY_KILL_SWITCH=false`
  - `R10_LEGACY_ROLLBACK_ENABLED=false`
  - `R10_PAPER_ROUTE_ENABLED=true`
- Secret bindings (values intentionally not exported):
  - `MT5_OBSERVATION_ENABLED`
  - `REVIEW_PAGE_URL`
  - `SIGNAL_API_KEY`
  - `TELEGRAM_BOT_TOKEN`
  - `TELEGRAM_CHAT_ID`

## Migration safety requirements

1. Keep this Worker, its Durable Object namespace, existing bindings, secrets, and routes active until a replacement passes shadow validation.
2. Never copy secret values into GitHub. Use protected repository/environment secrets if a future replacement requires them.
3. A replacement must preserve Durable Object state semantics: queue persistence, deduplication, leases, acknowledgements, retry reservations, and notification delivery.
4. Do not create a second Telegram sender against production events during parallel testing. Use a non-delivering test sink or isolated Telegram test chat.
5. Preserve the R10 paper-only gates and MT5 observation-only behavior. No broker execution is authorized.
6. Any Durable Object namespace or storage migration requires an explicit state-transfer and rollback plan. A GitHub Actions workflow alone is not a durable queue.

## Known event surfaces to regression-test

- Standard signal notifications and daily summaries.
- Research-shadow and forward-test notifications, including the R75 M15 countertrend route.
- R10 paper alert deduplication and delivery reservations.
- Signal outcome notifications: TP1, TP2, SL, SL-after-TP1, expired, and ambiguous.
- MT5 observation queue: ingest, next/lease, acknowledgement, and deal/outcome updates.
- Authentication, invalid payload rejection, feature-flag gates, and disabled execution routes.

## Snapshot limitations

This source snapshot does not include secret values or the live Durable Object's stored records. The existing namespace remains the authoritative state store. Verify the Worker deployment and binding configuration before any future restore or cutover.
