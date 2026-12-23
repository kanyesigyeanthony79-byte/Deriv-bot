# Telegram persistent storage contract

Captured: 2026-12-23  
Status: provider-neutral implementation contract; no provider selected and no production cutover authorized.

## Purpose

Define the behavior that a replacement for the Telegram Worker's Durable Object queue must preserve. This document is an implementation contract, not a claim that a replacement service or database has been provisioned.

## Required logical records

### signals
- Primary key: internal immutable record ID.
- Unique key: `signal_id`.
- Fields: original validated payload, market ID, direction, category, creation time, expiry time, lifecycle status, lease owner, lease deadline, acknowledgement status and timestamps.
- Preserve original event payloads for audit and reconciliation.

### delivery_reservations
- Unique key: `signal_id` plus delivery channel/purpose.
- Fields: pending/sending/sent state, reservation owner, lease deadline, attempt count, sent timestamp and last error.
- Repeated reservation requests must return the existing state rather than create a second delivery.

### trade_baskets and trade_positions
- Unique basket key: `signal_id` + `client_id`.
- Unique position key: `client_id` + `position_id`.
- Store demo-account metadata, expected legs, opened positions, deal tickets, close reasons, realized P/L and source timestamps.
- Reject live-account reports. Preserve TP1, TP2, SL, SL-after-TP1, manual/other and ambiguous states without silently converting unknown outcomes into wins or losses.

### notification_outbox
- Unique key: stable `notification_id`.
- Fields: event type, payload snapshot, pending/sending/sent/failed state, attempt count, lease deadline, Telegram message ID, last error and timestamps.
- Persist notification intent before sending. Claim work atomically. Acknowledge only after Telegram confirms success.
- Telegram delivery is not exactly-once; design for at-least-once delivery and make duplicate risk observable.

### clients and migration_checkpoints
- Client records capture validated identity and lease audit data.
- Migration checkpoints record export/import watermarks, counts, checksums and reconciliation status.

## Atomic operation contracts

1. **Enqueue:** insert a signal only if its unique signal ID does not exist; return duplicate status for repeats.
2. **Claim next:** atomically claim the oldest eligible signal and set owner plus lease expiry. Two clients must not own the same active lease.
3. **Acknowledge:** accept only the current lease owner; make repeated identical acknowledgements idempotent.
4. **Recover:** expired leases become eligible again according to existing retry/expiry rules.
5. **Reserve delivery:** atomically create or claim a reservation; sent reservations cannot be re-sent as new work.
6. **Record outcome:** deduplicate incoming deals/events by stable IDs and update basket state transactionally.
7. **Outbox delivery:** claim pending notifications with a lease; record success only after Telegram's success response; release or retry failed sends with bounded backoff.

## API compatibility boundary

The replacement must implement and contract-test the existing authenticated route inventory before cutover:

- `/health`
- `/shadow/research`
- `/mt5/ingest`
- `/mt5/next`
- `/mt5/ack`
- `/mt5/basket-opened`
- `/mt5/trade-event`
- `/mt5/trades`
- `/mt5/health`

Preserve method restrictions, API-key authentication, validation, response status/body semantics and CORS behavior where clients depend on them. Do not log credentials or full secret-bearing headers.

## Required verification before production

- Concurrent duplicate enqueue and concurrent claim tests.
- Lease expiry and process-restart recovery tests.
- Duplicate acknowledgement and stale-owner rejection tests.
- Delivery reservation race, retry and sent-deduplication tests.
- Outcome/deal deduplication and basket reconciliation tests.
- Outbox recovery after process termination before and after Telegram response.
- Mock Telegram transport in CI; separate test chat only after explicit approval.
- Real disposable database integration tests, backup/restore rehearsal and migration count/checksum reconciliation.
- Shadow comparison against the current Worker for queue depth, event counts, latency, retries, duplicate deliveries, outcomes and daily summary totals.

## Provider and safety decision gates

Before provisioning, document the provider, monthly cost, region, data retention, backup/restore guarantees, service availability, secret management and exit/export path. Do not create paid infrastructure without explicit provider and cost approval.

Keep the Cloudflare Worker, Durable Object namespace, bindings and secrets active until all acceptance criteria pass and a controlled cutover is explicitly approved. Never run two production Telegram senders in parallel. Keep broker execution disabled throughout this migration.


## Initial PostgreSQL-compatible schema artifact

The first versioned schema is at `telegram_storage/migrations/0001_initial.sql`. It defines the logical tables and uniqueness/validation constraints for signals, delivery reservations, clients, demo trade baskets/positions, notification outbox and migration checkpoints.

This SQL file is not a deployed database, does not select a hosting provider, and must first be applied to a disposable test database. Runtime transaction code, concurrency tests, backup/restore and provider-specific deployment remain separate gates.
