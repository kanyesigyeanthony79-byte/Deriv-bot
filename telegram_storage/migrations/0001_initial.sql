-- PostgreSQL-compatible logical schema for the Telegram queue replacement.
-- This is a versioned schema artifact only: no database/provider is provisioned here.
-- Apply only to a disposable test database until provider approval and migration review.

BEGIN;

CREATE TABLE IF NOT EXISTS signals (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  signal_id TEXT NOT NULL UNIQUE,
  market_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('BUY', 'SELL')),
  category TEXT,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'leased', 'acknowledged', 'expired', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ,
  lease_owner TEXT,
  lease_until TIMESTAMPTZ,
  acknowledged_at TIMESTAMPTZ,
  acknowledgement JSONB,
  CHECK ((lease_owner IS NULL) = (lease_until IS NULL))
);
CREATE INDEX IF NOT EXISTS signals_claim_idx
  ON signals (created_at, id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS signals_lease_expiry_idx
  ON signals (lease_until) WHERE status = 'leased';

CREATE TABLE IF NOT EXISTS delivery_reservations (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  signal_id TEXT NOT NULL REFERENCES signals(signal_id),
  purpose TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
  reservation_owner TEXT,
  lease_until TIMESTAMPTZ,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  sent_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (signal_id, purpose),
  CHECK ((reservation_owner IS NULL) = (lease_until IS NULL))
);
CREATE INDEX IF NOT EXISTS delivery_reservations_work_idx
  ON delivery_reservations (status, lease_until, created_at);

CREATE TABLE IF NOT EXISTS clients (
  client_id TEXT PRIMARY KEY,
  display_name TEXT,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_seen_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS trade_baskets (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  signal_id TEXT NOT NULL,
  client_id TEXT NOT NULL REFERENCES clients(client_id),
  market_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('BUY', 'SELL')),
  account_mode TEXT NOT NULL CHECK (account_mode = 'DEMO'),
  account_currency TEXT NOT NULL CHECK (account_currency = 'USD'),
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN',
  terminal_outcome TEXT,
  realized_profit NUMERIC(18, 6) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (signal_id, client_id)
);

CREATE TABLE IF NOT EXISTS trade_positions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  basket_id BIGINT NOT NULL REFERENCES trade_baskets(id) ON DELETE RESTRICT,
  client_id TEXT NOT NULL REFERENCES clients(client_id),
  position_id TEXT NOT NULL,
  deal_ticket TEXT,
  target_leg TEXT NOT NULL CHECK (target_leg IN ('TP1', 'TP2')),
  status TEXT NOT NULL DEFAULT 'OPEN',
  close_reason TEXT CHECK (close_reason IS NULL OR close_reason IN ('TP', 'SL', 'MANUAL', 'OTHER')),
  entry_price NUMERIC(20, 8) NOT NULL CHECK (entry_price > 0),
  close_price NUMERIC(20, 8),
  volume NUMERIC(20, 8) NOT NULL CHECK (volume > 0),
  realized_profit NUMERIC(18, 6),
  opened_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (client_id, position_id),
  UNIQUE (client_id, deal_ticket)
);

CREATE TABLE IF NOT EXISTS notification_outbox (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  notification_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  lease_owner TEXT,
  lease_until TIMESTAMPTZ,
  telegram_message_id TEXT,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((lease_owner IS NULL) = (lease_until IS NULL))
);
CREATE INDEX IF NOT EXISTS notification_outbox_claim_idx
  ON notification_outbox (created_at, id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS notification_outbox_lease_idx
  ON notification_outbox (lease_until) WHERE status = 'sending';

CREATE TABLE IF NOT EXISTS migration_checkpoints (
  checkpoint_key TEXT PRIMARY KEY,
  source_name TEXT NOT NULL,
  watermark JSONB NOT NULL,
  record_counts JSONB NOT NULL,
  checksums JSONB NOT NULL,
  reconciliation_status TEXT NOT NULL
    CHECK (reconciliation_status IN ('pending', 'matched', 'mismatch', 'approved')),
  notes TEXT,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMIT;
