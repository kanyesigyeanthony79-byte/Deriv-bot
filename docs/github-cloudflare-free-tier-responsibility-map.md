# GitHub and Cloudflare responsibility boundary

Captured: 2026-12-23  
Status: migration planning and verified workflow inventory; no production routing changes.

## Objective

Use existing GitHub-hosted repository and Actions capacity wherever it can safely perform the work. Retain the already-subscribed Cloudflare services only for capabilities that cannot yet be replaced by a reliable free GitHub-native design. Do not add a paid provider or increase subscription spend without explicit approval.

## Current responsibility map

| Function | Current location | Migration decision |
|---|---|---|
| Source code, reviews, CI and test evidence | GitHub | Keep on GitHub. |
| Daily report schedule and archive generation | GitHub Actions | Keep on GitHub. The workflow uses the existing authenticated Telegram Worker for delivery; do not create a second sender. |
| Research and market scanner compute | GitHub Actions | Keep the scanner implementation and compute on GitHub. Preserve its current dispatch and state-write contract during migration. |
| Scheduler pilot and cadence evidence | GitHub Actions | Keep as measurement only. It does not call Deriv, Telegram, KV or MT5. |
| Watchdog and workflow recovery | GitHub Actions | Keep GitHub workflow monitoring here. Preserve the explicit no-auto-recovery rule for R10. |
| R10 paper scan dispatch | Cloudflare watchdog today | Do not add a competing GitHub cron. GitHub Actions cron has a five-minute minimum and can be delayed; it is not an equivalent replacement for the current minute-level dispatch contract. First build and compare a safe replacement path. |
| Authenticated Telegram relay and direct research notification | Cloudflare Worker today | Retain until a compatible free endpoint and mock-tested delivery path are proven. GitHub Actions is not a continuously reachable HTTP API. |
| Durable queue, leases, acknowledgements and delivery reservations | Cloudflare Durable Object today | Retain until persistent transactional storage and restart-safe queue processing are available and verified. GitHub artifacts or repository JSON commits are not an equivalent transactional queue. |
| MT5 observation queue routes | Cloudflare Worker + Durable Object | Keep server-side execution gates closed. Do not migrate by enabling execution or by weakening demo validation. |
| Historical reports and audit records | GitHub repository/artifacts | Continue using GitHub; do not claim missing days as verified unless source records support them. |

## GitHub Actions scheduling limits

- GitHub Actions scheduled workflows use cron and are not a real-time scheduler; the minimum cron interval is five minutes.
- Scheduled runs can be delayed during periods of high load and may be dropped in some cases.
- Scheduled workflows run from the default branch.
- A GitHub cron that merely resembles a Cloudflare cron is not proof of equivalent timing or delivery.
- Do not activate a second production scanner or Telegram sender while Cloudflare remains active.

## Safe cost-reduction sequence

1. Keep scanner logic, research analysis, tests, daily report generation and archives in GitHub.
2. Use GitHub Actions artifacts and repository-backed journals for bounded, auditable evidence where the current design already supports them.
3. Measure GitHub scheduler cadence against actual dispatch/run timestamps before proposing any schedule substitution.
4. Keep Cloudflare for authenticated always-reachable relay and durable queue behavior until a free substitute passes compatibility, concurrency, recovery and delivery tests.
5. If a Cloudflare function can be retired without losing these capabilities, export and reconcile its data first, then seek explicit approval for a controlled cutover.
6. Reassess actual Cloudflare usage and quota after a representative full-day observation; do not infer savings solely from code changes.

## Acceptance gates before any Cloudflare retirement

- All existing route contracts, authentication, method restrictions, CORS and payload validation are covered.
- R10 remains paper-only and retains its existing provider, emergency-stop and rollback gates.
- R75 and Step 300 research routes pass mock-only delivery tests.
- Persistent queue concurrency, lease ownership, duplicate suppression and restart recovery pass disposable integration tests.
- Notification outbox retries and Telegram failure recovery are proven.
- Export/import counts and checksums reconcile; backup/restore is rehearsed.
- Shadow comparison shows no missing or duplicate signals, deliveries, outcomes or daily summaries.
- There is one production Telegram sender only.
- Broker execution remains disabled.
- User explicitly approves the cutover.

## Current status

The GitHub test additions for Worker authentication, MT5 guards, outcome validation, daily-summary policy, R75 M15 countertrend and Step Index 300 research delivery are tests against the archived Worker source in an isolated Node VM. They do not modify production routing or contact Telegram.

The PostgreSQL-compatible SQL schema is a versioned artifact only. No database is provisioned or selected. It must be applied to a disposable database and tested before it can be treated as an implementation.

Cloudflare production Workers and Durable Object state must remain active until the acceptance gates above pass.
