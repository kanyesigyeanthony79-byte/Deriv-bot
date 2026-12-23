# Deriv workflow scheduling and migration audit

Captured: 2026-12-23  
Scope: read-only inventory of the current GitHub Actions workflows after PR #260. This document records observed configuration; it does not change production schedules or routing.

## Workflow inventory

| Workflow | Trigger / role | Migration treatment |
|---|---|---|
| Deriv Market Monitor (`.github/workflows/deriv-scanner.yml`) | Push-path and manual dispatch; runs `hosted_scanner.js`, calls Deriv and the existing authenticated Telegram Worker, then persists scanner journals to `main`. | Keep scanner compute and journals on GitHub. Preserve Cloudflare dispatch contract and single Telegram sender. |
| Scanner Watchdog (`.github/workflows/scanner-watchdog.yml`) | GitHub schedule every five minutes, plus workflow completion/manual triggers. Monitors Deriv Market Monitor and R10. | Keep on GitHub. R10 `autoRecover:false` is a required safety boundary; do not add generic recovery dispatches. |
| Daily Telegram Report (`.github/workflows/daily-report.yml`) | Scheduled retries, manual dispatch and validation on relevant pull requests. Generates report/archive and uses existing Telegram Worker for delivery. | Keep generation/archive on GitHub; retain existing delivery relay until a compatible replacement is proven. |
| GitHub Scheduler Pilot (`.github/workflows/github-scheduler-pilot.yml`) | Two five-minute-offset cron expressions; records scheduler evidence only. No Deriv, Telegram, KV or MT5 calls. | Measurement only. Do not promote to production dispatch based on cron configuration alone. |
| Volatility 10 Transition Forward Test (`.github/workflows/volatility10-paper.yml`) | Workflow dispatch only. Cloudflare supplies paper-provider, emergency-stop, Telegram and route gate inputs. | Cloudflare remains the active minute-level dispatcher. Do not add a GitHub schedule or generic watchdog recovery. |
| Independent Research Shadow Telegram Collector (`.github/workflows/research-shadow-telegram.yml`) | Has a five-minute schedule, but its only job is guarded by `if: false`. | Inactive rollback/history workflow. Research is currently run inside Deriv Market Monitor; do not enable this second collector without a deduplication and single-sender review. |

## Confirmed scheduling detail

The daily report cron expressions currently cover:
- 21:15, 21:30 and 21:45 UTC through 23:45 UTC; and
- 00:00 through 03:45 UTC at 15-minute intervals.

Uganda is UTC+3, so the final scheduled retry is **06:45 EAT**, not 05:45 EAT as stated in the workflow comment. This audit records the discrepancy; the schedule itself is unchanged. Confirm the intended retry window before changing either the comment or cron expressions.

## Important boundaries

- The five-minute scheduler pilot is not a production scanner and must not contact Deriv, Telegram, KV or MT5.
- The R10 workflow has no native cron. Its dispatch inputs carry the current Cloudflare safety gates.
- The scanner and daily-report workflows call the existing Telegram Worker. Do not create a second production sender.
- The independent research collector remains disabled to avoid duplicate collection/delivery.
- MT5 execution remains disabled; research and paper collection only.
- No Cloudflare Worker, Durable Object, secret, binding, workflow schedule or production route was changed during this audit.

## Next safe migration work

1. Add and run workflow-contract tests that assert the above safety boundaries without invoking production endpoints.
2. Continue validating the GitHub scheduler pilot against actual run timestamps; do not infer reliable cadence from cron expressions alone.
3. Keep Cloudflare dispatch/relay/queue active until a free replacement passes persistence, concurrency, restart recovery, outbox retry and shadow-comparison tests.
4. Reconcile historical signal and daily-report records separately; do not treat absent dates as zero performance or reconstructed values as verified.
