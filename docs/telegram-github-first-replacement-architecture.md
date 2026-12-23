# Telegram delivery migration — GitHub-first architecture decision

Captured: 2026-12-23  
Status: design gate; no production cutover authorized  
Baseline: [live Worker snapshot](../cloudflare/archive/deriv-telegram-alerts.live.js) and [migration baseline](../cloudflare/archive/TELEGRAM_WORKER_MIGRATION_BASELINE.md)

## Decision summary

GitHub can own the source code, tests, deployment definitions, monitoring, scheduled jobs, and audit history. GitHub Actions alone cannot replace the Telegram Worker's Durable Object as a reliable always-available transactional queue.

The replacement therefore needs two distinct layers:

1. **GitHub control plane:** versioned source, CI, deployment workflow, operational reports, and scheduled maintenance/reconciliation jobs.
2. **Persistent runtime/state layer:** a continuously reachable API plus transactional durable storage for queue records, leases, deduplication, acknowledgements, retry reservations, and notification outbox state.

If the requirement is literally to remove every non-GitHub runtime and database, the Telegram Durable Object must remain in production. Do not simulate durable state with Actions artifacts, cache, workflow logs, or commits to the repository.

## Existing production contract

The replacement must preserve all of the following before any cutover:

- Authenticated API requests; preserve the current API-key boundary and never log credentials.
- Durable signal queue, stable signal identifiers, duplicate enqueue idempotency, and queue ordering.
- Lease ownership, lease expiry/recovery, client identity validation, and acknowledgement idempotency.
- R10 forward-test delivery reservation, in-flight protection, retry release, and sent deduplication.
- Research-shadow and forward-test Telegram routes, including the isolated R75 M15 countertrend route and current approved-event validation.
- Daily summary delivery and signal lifecycle/outcome notifications: TP1, TP2, SL, SL-after-TP1, expired, and ambiguous.
- MT5 observation/demo reporting, deal-history reconciliation, and notification acknowledgement. Execution remains disabled.
- Existing market/direction filters, R10 paper-only gates, R75 route isolation, and all current feature flags.
- Health/queue-depth reporting, retry behavior, and operational visibility.

The live Durable Object namespace contains state that is not present in this source archive. A source snapshot is not a state backup.

## Deployment options

| Option | Advantages | Limitations | Decision |
|---|---|---|---|
| GitHub Actions + repository files/artifacts only | GitHub-centric; easy audit | No always-on API, no transactional queue, schedules can be delayed; artifacts/cache are not a queue database | Reject as a Durable Object replacement |
| GitHub Actions + managed PostgreSQL + small API runtime | GitHub remains control plane; transactions, uniqueness constraints, leases and outbox can be implemented | Requires selecting and operating a non-Cloudflare persistent database/API provider | Preferred migration direction if removing Cloudflare is mandatory |
| Keep Cloudflare Worker + Durable Object, move source/tests/operations to GitHub | Lowest migration risk; retains current semantics | Telegram runtime and durable state remain on Cloudflare | Safe fallback until replacement is proven |

Do not select or provision a paid third-party service without an explicit provider and cost decision.

## Required storage model

Use a transactional relational model or an equivalent store with atomic conditional updates:

- `signals`: immutable payload, signal ID unique, status, queued/created timestamps, expiry, lease owner and lease deadline, acknowledgement result.
- `delivery_reservations`: signal ID unique, pending/sent state, reservation lease deadline, sent timestamp, retry metadata.
- `trade_baskets` and `trade_positions`: idempotent MT5 observation/deal ingestion and derived outcome state.
- `notification_outbox`: stable notification ID unique, payload, pending/sending/sent/failed state, attempts, lease deadline, Telegram message ID, last error.
- `clients` or lease metadata: validated client identity and lease audit fields.
- `migration_checkpoints`: export/import watermark and reconciliation evidence.

Use database transactions for enqueue + queue-index updates, lease acquisition, acknowledgements, delivery reservation, and outbox state transitions. Add unique constraints on signal/event/notification identifiers. A worker must claim outbox rows atomically, send once per idempotency key where supported, and acknowledge only after Telegram confirms success. Telegram's send API is not an exactly-once transport; retries must be designed for at-least-once delivery with duplicate risk explicitly measured.

## GitHub-first execution model

- GitHub repository stores the API/runtime source, schema migrations, tests, infrastructure definitions, and runbooks.
- GitHub Actions runs CI, deploys the runtime, applies reviewed schema migrations, and produces daily reconciliation/report artifacts.
- A continuously reachable API receives signal events and exposes authenticated queue/ack/health endpoints.
- A background worker claims durable outbox work and sends Telegram messages.
- GitHub Actions scheduled jobs are for reconciliation, backups/exports, stale-lease sweeps, and daily reports—not the primary low-latency queue consumer.
- Store credentials only in protected environment secrets or the selected provider's secret manager. Never commit live tokens or API keys.

## Shadow validation and cutover gates

1. Implement a storage adapter and runtime API against the full existing route contract.
2. Run deterministic tests against a real disposable database, including concurrent enqueue, concurrent lease claims, process restart, expired lease recovery, duplicate acknowledgements, retry after send failure, and notification outbox recovery.
3. Use a mock Telegram transport first. Then use a separate test chat; never dual-send production alerts.
4. Compare event counts, queue depth, delivery latency, duplicates, retries, outcome totals, and daily summaries against the live Worker.
5. Design and rehearse state export/import from the Durable Object, with counts and checksums. Do not assume the archived JavaScript contains stored queue records.
6. Run a controlled cutover with a documented rollback point and one active production sender at all times.
7. Retire Cloudflare only after sustained evidence and an explicit final approval.

## Immediate next implementation tasks

- Complete route inventory and map each production route to a contract test.
- Add tests for all event validators, shadow route restrictions, daily summaries, outcome events, and MT5 observation/reporting—not just the core queue.
- Build provider-neutral storage interfaces and migrations, without selecting a paid provider.
- Record the provider choice, expected monthly cost, region, backup/restore behavior, and secrets model before provisioning.
- Keep `deriv-telegram-alerts`, its Durable Object namespace, bindings, secrets, and routes active throughout this work.

## Non-goals and hard safety limits

- No broker execution, live trading, or enabling of MT5 execution.
- No changes to signal strategy, pair filters, R10/R75 forward-test rules, or Telegram production routing.
- No production messages during test runs.
- No deletion or disabling of the existing Worker or Durable Object before acceptance gates pass.
