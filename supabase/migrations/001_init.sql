-- ORBITCOLLECT PostgreSQL / Supabase Schema
-- Run via Supabase SQL Editor or psql against your database.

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
  last_error TEXT NULL
);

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
