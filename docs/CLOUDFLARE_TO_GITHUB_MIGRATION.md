# Cloudflare-to-GitHub migration

Status: audit and staged migration plan. This branch is intentionally non-production until all acceptance checks pass.

## Preservation rules

- Keep all Cloudflare Workers, Durable Objects, KV namespaces, routes, schedules, and secrets active during migration.
- Do not change signal eligibility, pair-direction filters, TP/SL lifecycle, Telegram content, or delivery deduplication as part of infrastructure migration.
- Keep MT5 execution disabled. Preserve observation-only behaviour and existing client identity.
- Do not enable broker routing or real-money execution.
- Retain the existing GitHub Actions and Pages deployment as the primary research and reporting runtime.

## Audited Cloudflare dependencies

1. `deriv-telegram-alerts`
   - Authenticated HTTP routes used by the GitHub scanners and daily report.
   - Telegram message formatting and delivery.
   - Research-shadow route.
   - R10 delivery reservation/deduplication.
   - MT5 observation/queue routes backed by a Durable Object.
2. `deriv-mtf-watchdog`
   - Still requires schedule/configuration and dependency inventory before retirement.
3. `deriv-hosted-scanner`
   - Still requires schedule/configuration and dependency inventory before retirement.
4. KV namespace state includes scheduler/watchdog keys. Do not delete or rewrite it before a verified export and parity check.

## Existing GitHub responsibilities

- `.github/workflows/deriv-scanner.yml`: main scanner; currently expects `TELEGRAM_WORKER_URL` and `SIGNAL_API_KEY`.
- `.github/workflows/research-shadow-telegram.yml`: scheduled every five minutes but its job is disabled; research currently runs from the main scanner.
- `.github/workflows/daily-report.yml`: daily report schedule and archive; currently expects Worker URL/API key.
- `.github/workflows/scanner-watchdog.yml`: GitHub watchdog, but R10 auto-recovery is disabled and cadence audit still measures Cloudflare dispatches.
- `.github/workflows/volatility10-paper.yml`: R10 paper scanner.
- GitHub Pages hosts the dashboard/archive.

## Migration stages

### Stage 1 — establish GitHub-native Telegram delivery
- Add a Node.js delivery adapter that calls the Telegram Bot API directly.
- Port and test each existing Worker message format and validation rule before switching any caller.
- Preserve per-signal idempotency, especially R10 reserve/ack/release behaviour.
- Add tests for duplicate delivery, Telegram API failure, rate limiting, malformed payloads, and paper/demo-only labelling.
- Require GitHub Actions secrets `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`. Never store values in repository files or logs.
- Keep Worker delivery as rollback until parallel comparison passes.

### Stage 2 — switch GitHub callers one at a time
- Research-shadow messages.
- Daily report messages.
- Main scanner messages.
- R10 paper messages.
- Verify message counts, formatting, signal IDs, and deduplication after each switch.

### Stage 3 — remove external scheduler dependency
- Replace Cloudflare-triggered dispatches with GitHub-native schedules where timing and run limits permit.
- Update watchdog cadence checks to count native `schedule` events, not legacy Cloudflare dispatch labels.
- Retain the conservative R10 provider/emergency-stop gates; do not enable generic watchdog recovery until those gates are represented in GitHub.

### Stage 4 — MT5 observation queue replacement
- Inventory every queue operation and state transition.
- Select a durable, always-reachable replacement. GitHub Actions alone is not a continuously running HTTP service and must not be used as a pretend replacement for the MT5 polling API.
- Export and reconcile queue state before cutover.
- Keep execution disabled throughout.

### Stage 5 — retire Cloudflare
- Only after all callers use the replacement, queue parity is verified, and a parallel observation period passes.
- Export KV/queue state and preserve an audit snapshot.
- Disable schedules first, then routes/workers only after no live callers remain.
- Confirm no GitHub workflow still references Cloudflare Worker URLs or secrets.

## Known audit issue

A previous R10 forward-research workflow completed signal processing but failed while persisting its journal because the Git branch changed during the write. This is a Git journal concurrency/persistence issue, not a strategy-performance result. Resolve with serialized writes or a shared persistence lock and verify the retry path.

## Current cutover status

No production endpoint, secret, schedule, Worker, Durable Object, or KV record has been modified or disabled. The current production system remains on its existing routes.
