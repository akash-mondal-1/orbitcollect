-- ORBITCOLLECT PostgreSQL / Supabase Schema
-- Safe to re-run (idempotent DDL). Run via Supabase SQL Editor or psql.

CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  reference_code TEXT NOT NULL UNIQUE,
  customer_label TEXT NOT NULL,
  description TEXT NOT NULL,
  expected_amount_stroops BIGINT NOT NULL CHECK (expected_amount_stroops > 0),
  received_amount_stroops BIGINT NOT NULL DEFAULT 0 CHECK (received_amount_stroops >= 0),
  asset_code TEXT NOT NULL DEFAULT 'USDC',
  asset_issuer TEXT NOT NULL,
  token_contract_id TEXT NOT NULL,
  vault_contract_id TEXT NOT NULL,
  muxed_id TEXT NOT NULL UNIQUE,
  muxed_address TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'PARTIAL', 'PAID', 'OVERPAID', 'CANCELLED')),
  paid_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices (status);
CREATE INDEX IF NOT EXISTS idx_invoices_created_at ON invoices (created_at DESC);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL UNIQUE,
  tx_hash TEXT NOT NULL,
  ledger BIGINT NOT NULL,
  ledger_closed_at TIMESTAMPTZ NOT NULL,
  from_address TEXT NOT NULL,
  to_contract_id TEXT NOT NULL,
  token_contract_id TEXT NOT NULL,
  to_muxed_id TEXT NULL,
  amount_stroops BIGINT NOT NULL CHECK (amount_stroops > 0),
  invoice_id TEXT NULL REFERENCES invoices(id) ON DELETE SET NULL,
  verification_status TEXT NOT NULL CHECK (verification_status IN ('VERIFIED', 'UNMATCHED', 'REJECTED')),
  verification_notes TEXT NULL,
  raw_event_json TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_invoice_id ON payments (invoice_id);
CREATE INDEX IF NOT EXISTS idx_payments_ledger ON payments (ledger DESC);
CREATE INDEX IF NOT EXISTS idx_payments_tx_hash ON payments (tx_hash);

CREATE TABLE IF NOT EXISTS withdrawals (
  id TEXT PRIMARY KEY,
  tx_hash TEXT NOT NULL UNIQUE,
  ledger BIGINT NOT NULL,
  vault_contract_id TEXT NOT NULL,
  token_contract_id TEXT NOT NULL,
  recipient_address TEXT NOT NULL,
  amount_stroops BIGINT NOT NULL CHECK (amount_stroops > 0),
  status TEXT NOT NULL CHECK (status IN ('CONFIRMED', 'FAILED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_withdrawals_created_at ON withdrawals (created_at DESC);

CREATE TABLE IF NOT EXISTS indexer_state (
  id TEXT PRIMARY KEY,
  last_ledger BIGINT NOT NULL DEFAULT 0,
  last_cursor TEXT NULL,
  last_synced_at TIMESTAMPTZ NULL,
  last_error TEXT NULL,
  sync_locked_until TIMESTAMPTZ NULL,
  sync_lock_owner TEXT NULL
);

ALTER TABLE indexer_state
  ADD COLUMN IF NOT EXISTS sync_locked_until TIMESTAMPTZ NULL;

ALTER TABLE indexer_state
  ADD COLUMN IF NOT EXISTS sync_lock_owner TEXT NULL;

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  details_json TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs (created_at DESC);

CREATE TABLE IF NOT EXISTS used_auth_nonces (
  nonce TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_used_auth_nonces_expires ON used_auth_nonces (expires_at);

INSERT INTO indexer_state (id, last_ledger, last_cursor, last_synced_at, last_error)
VALUES ('default', 0, NULL, NULL, NULL)
ON CONFLICT (id) DO NOTHING;

-- Lock down Supabase PostgREST Data API (anon / authenticated JWT roles)
-- All application database access runs strictly server-side via DATABASE_URL.
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE withdrawals ENABLE ROW LEVEL SECURITY;
ALTER TABLE indexer_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE used_auth_nonces ENABLE ROW LEVEL SECURITY;
