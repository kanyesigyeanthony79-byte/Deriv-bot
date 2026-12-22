# Cloudflare to GitHub migration audit — 22 December 2026

## Objective
Move all Deriv Signal Assistant work that GitHub can reliably operate into the existing GitHub repository while preserving signal generation, Telegram delivery, research journals, daily reporting, and demo-only safety controls.

## Verified current architecture

### GitHub repository
- Repository: `kanyesigyeanthony79-byte/Deriv-bot`
- Existing Actions include Deriv Market Monitor, R10 paper scanner, scanner watchdog, research-shadow, daily Telegram report, and market-specific forward-research workflows.
- R10 paper workflow has a native GitHub schedule every five minutes, but most observed recent R10 runs are still Cloudflare-triggered workflow_dispatch runs.
- Daily report workflow and archive generation already run on GitHub.
- GitHub Pages deployments are succeeding.

### Cloudflare resources
- `deriv-mtf-watchdog`: one-minute Cron Trigger; dispatches the legacy Deriv Market Monitor and R10 paper workflow through the GitHub API. Uses KV namespace `DERIV_MTF_WATCHDOG_STATE`.
- `deriv-telegram-alerts`: authenticated HTTP API used for Telegram signal/research delivery and MT5 observation/trade-event endpoints. Uses Durable Object `ExecutionQueue` for deduplication, leases, queue state, and demo trade notifications.
- `deriv-hosted-scanner`: separately deployed Worker. Its retirement requires a reference/traffic check before removal.

## Audit findings
1. The legacy Deriv Market Monitor workflow has a run stuck in queued state since 2026-12-07 (run 47899746719).
2. The GitHub Scanner Watchdog attempted normal cancellation on 2026-12-22 but received HTTP 409, then failed before dispatching recovery.
3. The Cloudflare scheduler's latest recorded tick reports that the legacy scanner is skipped because of the same stale queued run.
4. The Cloudflare watchdog KV namespace currently has three keys: scheduler_last_tick, watchdog_alert_signature, and watchdog_status. These are operational state, not a large signal database.
5. The Telegram Worker has no Cron Trigger. It is an inbound HTTP service, not merely a scheduled task.
6. The Telegram Worker Durable Object stores queue leases/deduplication and MT5 trade-event records. GitHub Actions and GitHub Pages cannot host a continuously available inbound HTTP endpoint or replace Durable Object semantics by themselves.
7. Cloudflare secret values are not exportable/readable through the audit API. The names can be inventoried, but any direct-Telegram migration would require re-entering the bot token/chat ID and API key as GitHub Actions secrets.

## Safe migration sequence
1. Repair GitHub watchdog handling for stale queued runs; verify recovery before changing scheduler ownership.
2. Add a guarded native GitHub schedule for the legacy scanner. Keep it disabled by default until the Cloudflare scheduler is ready to be retired.
3. Verify the native schedule's cadence, journal commits, Telegram delivery, deduplication, and daily reports before cutover.
4. Migrate the one-minute watchdog's state and dispatch logic to GitHub where feasible. GitHub Actions scheduled workflows have a five-minute minimum and are not a hard real-time scheduler, so the one-minute Cloudflare trigger cannot be reproduced exactly by GitHub Actions.
5. Keep the Telegram Worker as a minimal compatibility/API bridge until the MT5 observation/trade endpoints and Durable Object queue have a replacement with an always-on HTTPS endpoint. Do not disable it during the scanner scheduler migration.
6. Verify whether `deriv-hosted-scanner` is still referenced or receiving traffic. Retire only after a clean dependency check.
7. Remove Cloudflare schedules/bindings only after a parallel verification window and rollback plan.

## Safety invariants
- Research and demo-only operation; no live broker execution.
- Preserve existing pair-direction blocks and R10/R75 routing restrictions.
- Do not replay historical signals during cutover.
- Do not reset or discard signal journals, delivery deduplication, MT5 trade records, or daily report archives.
- Keep the original Cloudflare Worker deployments available for rollback until validation passes.

## Current status
Audit complete. This change repairs the GitHub watchdog's handling of a stale queued run. It does not disable Cloudflare or change live scanner/Telegram routing.
