import crypto from "node:crypto";
import { Pool, type PoolClient } from "pg";
import {
  encodeMuxedContractAddress,
  reconcileInvoicePayment,
  type InvoiceStatus,
  type ParsedSacTransferEvent,
} from "@orbitcollect/stellar-core";
import { generateSafeMuxedId, serializeRawEvent } from "./helpers.js";
import type { IngestTransferResult, OrbitStore } from "./store.js";
import type {
  AuditLogRecord,
  CreateInvoiceInput,
  DashboardMetrics,
  IndexerStateRecord,
  InvoiceRecord,
  PaymentRecord,
  WithdrawalRecord,
} from "./types.js";

function toIso(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

function mapInvoiceRow(row: Record<string, unknown>): InvoiceRecord {
  return {
    id: String(row.id),
    referenceCode: String(row.reference_code),
    customerLabel: String(row.customer_label),
    description: String(row.description),
    expectedAmountStroops: String(row.expected_amount_stroops),
    receivedAmountStroops: String(row.received_amount_stroops),
    assetCode: String(row.asset_code),
    assetIssuer: String(row.asset_issuer),
    tokenContractId: String(row.token_contract_id),
    vaultContractId: String(row.vault_contract_id),
    muxedId: String(row.muxed_id),
    muxedAddress: String(row.muxed_address),
    status: String(row.status) as InvoiceStatus,
    paidAt: row.paid_at ? toIso(row.paid_at) : null,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapPaymentRow(row: Record<string, unknown>): PaymentRecord {
  return {
    id: String(row.id),
    eventId: String(row.event_id),
    txHash: String(row.tx_hash),
    ledger: Number(row.ledger),
    ledgerClosedAt: toIso(row.ledger_closed_at),
    fromAddress: String(row.from_address),
    toContractId: String(row.to_contract_id),
    tokenContractId: String(row.token_contract_id),
    toMuxedId: row.to_muxed_id ? String(row.to_muxed_id) : null,
    amountStroops: String(row.amount_stroops),
    invoiceId: row.invoice_id ? String(row.invoice_id) : null,
    invoiceReferenceCode: row.invoice_reference_code
      ? String(row.invoice_reference_code)
      : null,
    verificationStatus: String(row.verification_status) as PaymentRecord["verificationStatus"],
    verificationNotes: row.verification_notes ? String(row.verification_notes) : null,
    rawEventJson: String(row.raw_event_json),
    createdAt: toIso(row.created_at),
  };
}

function mapWithdrawalRow(row: Record<string, unknown>): WithdrawalRecord {
  return {
    id: String(row.id),
    txHash: String(row.tx_hash),
    ledger: Number(row.ledger),
    vaultContractId: String(row.vault_contract_id),
    tokenContractId: String(row.token_contract_id),
    recipientAddress: String(row.recipient_address),
    amountStroops: String(row.amount_stroops),
    status: String(row.status) as WithdrawalRecord["status"],
    createdAt: toIso(row.created_at),
  };
}

export class PostgresStore implements OrbitStore {
  readonly driver = "postgres" as const;
  private pool: Pool;
  private initialized = false;

  constructor(connectionString: string) {
    const needsSsl =
      /supabase|pooler|sslmode=require/i.test(connectionString) &&
      !/localhost|127\.0\.0\.1/i.test(connectionString);

    this.pool = new Pool({
      connectionString,
      max: Number(process.env.PG_POOL_MAX || "5"),
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 10_000,
      ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
    });
    this.pool.on("error", (err) => {
      console.error("[orbitcollect-db] Unexpected PostgreSQL pool error:", err.message);
    });
  }

  private async withTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const res = await fn(client);
      await client.query("COMMIT");
      return res;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    await this.pool.query(`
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

      CREATE TABLE IF NOT EXISTS used_auth_nonces (
        nonce TEXT PRIMARY KEY,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      INSERT INTO indexer_state (id, last_ledger, last_cursor, last_synced_at, last_error)
      VALUES ('default', 0, NULL, NULL, NULL)
      ON CONFLICT (id) DO NOTHING;

      ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
      ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
      ALTER TABLE withdrawals ENABLE ROW LEVEL SECURITY;
      ALTER TABLE indexer_state ENABLE ROW LEVEL SECURITY;
      ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
      ALTER TABLE used_auth_nonces ENABLE ROW LEVEL SECURITY;
    `);
    this.initialized = true;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async createInvoice(input: CreateInvoiceInput): Promise<InvoiceRecord> {
    if (input.expectedAmountStroops <= 0n) {
      throw new Error("Expected amount must be positive");
    }

    let muxedId = input.muxedId ?? generateSafeMuxedId();
    for (let attempt = 0; attempt < 5; attempt++) {
      const existing = await this.pool.query(
        "SELECT id FROM invoices WHERE muxed_id = $1",
        [muxedId.toString()]
      );
      if (existing.rowCount === 0) break;
      if (input.muxedId !== undefined) {
        throw new Error(`Muxed ID ${muxedId.toString()} is already assigned to another invoice`);
      }
      muxedId = generateSafeMuxedId();
    }

    const muxedAddress = encodeMuxedContractAddress(input.vaultContractId, muxedId);
    const id = crypto.randomUUID();

    return this.withTx(async (client) => {
      const inserted = await client.query(
        `
        INSERT INTO invoices (
          id, reference_code, customer_label, description,
          expected_amount_stroops, received_amount_stroops,
          asset_code, asset_issuer, token_contract_id, vault_contract_id,
          muxed_id, muxed_address, status
        ) VALUES ($1,$2,$3,$4,$5,0,$6,$7,$8,$9,$10,$11,'PENDING')
        RETURNING *
        `,
        [
          id,
          input.referenceCode.trim(),
          input.customerLabel.trim(),
          input.description.trim(),
          input.expectedAmountStroops.toString(),
          input.assetCode,
          input.assetIssuer,
          input.tokenContractId,
          input.vaultContractId,
          muxedId.toString(),
          muxedAddress,
        ]
      );

      await client.query(
        `
        INSERT INTO audit_logs (id, entity_type, entity_id, action, details_json)
        VALUES ($1, 'INVOICE', $2, 'CREATED', $3)
        `,
        [
          crypto.randomUUID(),
          id,
          JSON.stringify({
            referenceCode: input.referenceCode,
            muxedId: muxedId.toString(),
            muxedAddress,
            expectedAmountStroops: input.expectedAmountStroops.toString(),
          }),
        ]
      );

      return mapInvoiceRow(inserted.rows[0]);
    });
  }

  async getInvoiceById(id: string): Promise<InvoiceRecord | null> {
    const res = await this.pool.query("SELECT * FROM invoices WHERE id = $1", [id]);
    return res.rows[0] ? mapInvoiceRow(res.rows[0]) : null;
  }

  async getInvoiceByMuxedId(muxedId: string): Promise<InvoiceRecord | null> {
    const res = await this.pool.query("SELECT * FROM invoices WHERE muxed_id = $1", [muxedId]);
    return res.rows[0] ? mapInvoiceRow(res.rows[0]) : null;
  }

  async listInvoices(status?: string): Promise<InvoiceRecord[]> {
    const res = status
      ? await this.pool.query(
          "SELECT * FROM invoices WHERE status = $1 ORDER BY created_at DESC",
          [status]
        )
      : await this.pool.query("SELECT * FROM invoices ORDER BY created_at DESC");
    return res.rows.map(mapInvoiceRow);
  }

  async cancelInvoice(id: string): Promise<InvoiceRecord> {
    return this.withTx(async (client) => {
      const res = await client.query("SELECT * FROM invoices WHERE id = $1 FOR UPDATE", [id]);
      if (!res.rows[0]) {
        throw new Error("Invoice not found");
      }
      const inv = mapInvoiceRow(res.rows[0]);
      if (inv.status === "PAID" || inv.status === "OVERPAID") {
        throw new Error(`Cannot cancel an invoice with status ${inv.status}`);
      }
      const updated = await client.query(
        "UPDATE invoices SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1 RETURNING *",
        [id]
      );
      await client.query(
        "INSERT INTO audit_logs (id, entity_type, entity_id, action, details_json) VALUES ($1, 'INVOICE', $2, 'CANCELLED', $3)",
        [crypto.randomUUID(), id, JSON.stringify({ previousStatus: inv.status })]
      );
      return mapInvoiceRow(updated.rows[0]);
    });
  }

  async ingestTransferEvent(event: ParsedSacTransferEvent): Promise<IngestTransferResult> {
    return this.withTx(async (client) => {
      const existing = await client.query(
        `
        SELECT p.*, i.reference_code AS invoice_reference_code
        FROM payments p
        LEFT JOIN invoices i ON p.invoice_id = i.id
        WHERE p.event_id = $1
        `,
        [event.eventId]
      );
      if (existing.rows[0]) {
        const payment = mapPaymentRow(existing.rows[0]);
        let invoice: InvoiceRecord | null = null;
        if (payment.invoiceId) {
          const invRes = await client.query("SELECT * FROM invoices WHERE id = $1", [
            payment.invoiceId,
          ]);
          if (invRes.rows[0]) invoice = mapInvoiceRow(invRes.rows[0]);
        }
        return { outcome: "DUPLICATE", payment, invoice };
      }

      const muxedIdStr = event.toMuxedId !== null ? event.toMuxedId.toString() : null;
      const invRes = muxedIdStr
        ? await client.query("SELECT * FROM invoices WHERE muxed_id = $1 FOR UPDATE", [
            muxedIdStr,
          ])
        : { rows: [] };

      const paymentId = crypto.randomUUID();
      if (!invRes.rows[0]) {
        const note =
          muxedIdStr === null
            ? "Transfer to base vault contract without a muxed ID (to_muxed_id missing)."
            : `No invoice found for muxed ID ${muxedIdStr}.`;

        const inserted = await client.query(
          `
          INSERT INTO payments (
            id, event_id, tx_hash, ledger, ledger_closed_at,
            from_address, to_contract_id, token_contract_id, to_muxed_id,
            amount_stroops, invoice_id, verification_status, verification_notes, raw_event_json
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NULL,'UNMATCHED',$11,$12)
          RETURNING *
          `,
          [
            paymentId,
            event.eventId,
            event.txHash,
            event.ledger,
            event.ledgerClosedAt,
            event.from,
            event.to,
            event.tokenContractId,
            muxedIdStr,
            event.amountStroops.toString(),
            note,
            serializeRawEvent(event),
          ]
        );

        await client.query(
          "INSERT INTO audit_logs (id, entity_type, entity_id, action, details_json) VALUES ($1, 'PAYMENT', $2, 'UNMATCHED_EVENT', $3)",
          [
            crypto.randomUUID(),
            paymentId,
            JSON.stringify({
              eventId: event.eventId,
              txHash: event.txHash,
              toMuxedId: muxedIdStr,
              amountStroops: event.amountStroops.toString(),
              note,
            }),
          ]
        );

        return {
          outcome: "UNMATCHED",
          payment: mapPaymentRow(inserted.rows[0]),
          invoice: null,
        };
      }

      const invoice = mapInvoiceRow(invRes.rows[0]);
      const reconciliation = reconcileInvoicePayment({
        expectedAmountStroops: BigInt(invoice.expectedAmountStroops),
        previousReceivedStroops: BigInt(invoice.receivedAmountStroops),
        incomingAmountStroops: event.amountStroops,
        currentStatus: invoice.status,
      });

      const paidAt =
        reconciliation.newStatus === "PAID" || reconciliation.newStatus === "OVERPAID"
          ? invoice.paidAt ?? event.ledgerClosedAt
          : invoice.paidAt;

      await client.query(
        `
        INSERT INTO payments (
          id, event_id, tx_hash, ledger, ledger_closed_at,
          from_address, to_contract_id, token_contract_id, to_muxed_id,
          amount_stroops, invoice_id, verification_status, verification_notes, raw_event_json
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'VERIFIED',$12,$13)
        `,
        [
          paymentId,
          event.eventId,
          event.txHash,
          event.ledger,
          event.ledgerClosedAt,
          event.from,
          event.to,
          event.tokenContractId,
          muxedIdStr,
          event.amountStroops.toString(),
          invoice.id,
          reconciliation.note,
          serializeRawEvent(event),
        ]
      );

      const updatedInvRes = await client.query(
        `
        UPDATE invoices
        SET received_amount_stroops = $1, status = $2, paid_at = $3, updated_at = NOW()
        WHERE id = $4
        RETURNING *
        `,
        [
          reconciliation.newReceivedStroops.toString(),
          reconciliation.newStatus,
          paidAt,
          invoice.id,
        ]
      );

      await client.query(
        "INSERT INTO audit_logs (id, entity_type, entity_id, action, details_json) VALUES ($1, 'INVOICE', $2, 'PAYMENT_RECONCILED', $3)",
        [
          crypto.randomUUID(),
          invoice.id,
          JSON.stringify({
            paymentId,
            eventId: event.eventId,
            txHash: event.txHash,
            ledger: event.ledger,
            incomingAmountStroops: event.amountStroops.toString(),
            previousStatus: invoice.status,
            newStatus: reconciliation.newStatus,
            newReceivedStroops: reconciliation.newReceivedStroops.toString(),
            note: reconciliation.note,
          }),
        ]
      );

      const paymentRes = await client.query(
        `
        SELECT p.*, i.reference_code AS invoice_reference_code
        FROM payments p
        LEFT JOIN invoices i ON p.invoice_id = i.id
        WHERE p.id = $1
        `,
        [paymentId]
      );

      return {
        outcome: "PROCESSED",
        payment: mapPaymentRow(paymentRes.rows[0]),
        invoice: mapInvoiceRow(updatedInvRes.rows[0]),
      };
    });
  }

  async listPayments(limit = 50, invoiceId?: string): Promise<PaymentRecord[]> {
    const res = invoiceId
      ? await this.pool.query(
          `
          SELECT p.*, i.reference_code AS invoice_reference_code
          FROM payments p
          LEFT JOIN invoices i ON p.invoice_id = i.id
          WHERE p.invoice_id = $1
          ORDER BY p.ledger DESC, p.created_at DESC
          LIMIT $2
          `,
          [invoiceId, limit]
        )
      : await this.pool.query(
          `
          SELECT p.*, i.reference_code AS invoice_reference_code
          FROM payments p
          LEFT JOIN invoices i ON p.invoice_id = i.id
          ORDER BY p.ledger DESC, p.created_at DESC
          LIMIT $1
          `,
          [limit]
        );
    return res.rows.map(mapPaymentRow);
  }

  async recordWithdrawal(input: {
    txHash: string;
    ledger: number;
    vaultContractId: string;
    tokenContractId: string;
    recipientAddress: string;
    amountStroops: bigint;
  }): Promise<WithdrawalRecord> {
    return this.withTx(async (client) => {
      const existing = await client.query(
        "SELECT * FROM withdrawals WHERE tx_hash = $1",
        [input.txHash]
      );
      if (existing.rows[0]) {
        return mapWithdrawalRow(existing.rows[0]);
      }

      const id = crypto.randomUUID();
      const inserted = await client.query(
        `
        INSERT INTO withdrawals (
          id, tx_hash, ledger, vault_contract_id, token_contract_id,
          recipient_address, amount_stroops, status
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,'CONFIRMED')
        RETURNING *
        `,
        [
          id,
          input.txHash,
          input.ledger,
          input.vaultContractId,
          input.tokenContractId,
          input.recipientAddress,
          input.amountStroops.toString(),
        ]
      );

      await client.query(
        "INSERT INTO audit_logs (id, entity_type, entity_id, action, details_json) VALUES ($1, 'WITHDRAWAL', $2, 'CONFIRMED', $3)",
        [
          crypto.randomUUID(),
          id,
          JSON.stringify({
            txHash: input.txHash,
            ledger: input.ledger,
            recipientAddress: input.recipientAddress,
            amountStroops: input.amountStroops.toString(),
          }),
        ]
      );

      return mapWithdrawalRow(inserted.rows[0]);
    });
  }

  async listWithdrawals(limit = 50): Promise<WithdrawalRecord[]> {
    const res = await this.pool.query(
      "SELECT * FROM withdrawals ORDER BY created_at DESC LIMIT $1",
      [limit]
    );
    return res.rows.map(mapWithdrawalRow);
  }

  async getIndexerState(): Promise<IndexerStateRecord> {
    const res = await this.pool.query("SELECT * FROM indexer_state WHERE id = 'default'");
    const row = res.rows[0];
    return {
      id: String(row.id),
      lastLedger: Number(row.last_ledger),
      lastCursor: row.last_cursor ? String(row.last_cursor) : null,
      lastSyncedAt: row.last_synced_at ? toIso(row.last_synced_at) : null,
      lastError: row.last_error ? String(row.last_error) : null,
    };
  }

  async updateIndexerState(
    patch: {
      lastLedger?: number;
      lastCursor?: string | null;
      lastSyncedAt?: string;
      lastError?: string | null;
    },
    expectedLockOwner?: string
  ): Promise<IndexerStateRecord> {
    const current = await this.getIndexerState();
    const nextLedger = patch.lastLedger ?? current.lastLedger;
    const nextCursor =
      patch.lastCursor !== undefined ? patch.lastCursor : current.lastCursor;
    const nextSyncedAt =
      patch.lastSyncedAt !== undefined ? patch.lastSyncedAt : current.lastSyncedAt;
    const nextError =
      patch.lastError !== undefined ? patch.lastError : current.lastError;

    const res = expectedLockOwner
      ? await this.pool.query(
          `
          UPDATE indexer_state
          SET last_ledger = $1, last_cursor = $2, last_synced_at = $3, last_error = $4
          WHERE id = 'default' AND sync_lock_owner = $5
          `,
          [nextLedger, nextCursor, nextSyncedAt, nextError, expectedLockOwner]
        )
      : await this.pool.query(
          `
          UPDATE indexer_state
          SET last_ledger = $1, last_cursor = $2, last_synced_at = $3, last_error = $4
          WHERE id = 'default'
          `,
          [nextLedger, nextCursor, nextSyncedAt, nextError]
        );

    if (expectedLockOwner && (res.rowCount ?? 0) === 0) {
      throw new Error("Indexer lease lost; refusing stale checkpoint write.");
    }

    return this.getIndexerState();
  }

  async listAuditLogs(limit = 50, entityId?: string): Promise<AuditLogRecord[]> {
    const res = entityId
      ? await this.pool.query(
          "SELECT * FROM audit_logs WHERE entity_id = $1 ORDER BY created_at DESC LIMIT $2",
          [entityId, limit]
        )
      : await this.pool.query(
          "SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT $1",
          [limit]
        );
    return res.rows.map((row) => ({
      id: String(row.id),
      entityType: String(row.entity_type),
      entityId: String(row.entity_id),
      action: String(row.action),
      detailsJson: String(row.details_json),
      createdAt: toIso(row.created_at),
    }));
  }

  async getDashboardMetrics(): Promise<DashboardMetrics> {
    const invoices = await this.listInvoices();
    const payments = await this.listPayments(1000);
    const withdrawals = await this.listWithdrawals(1000);

    let paidInvoices = 0;
    let pendingInvoices = 0;
    let partialInvoices = 0;
    let overpaidInvoices = 0;
    let cancelledInvoices = 0;
    let totalExpected = 0n;

    for (const inv of invoices) {
      totalExpected += BigInt(inv.expectedAmountStroops);
      if (inv.status === "PAID") paidInvoices++;
      else if (inv.status === "PENDING") pendingInvoices++;
      else if (inv.status === "PARTIAL") partialInvoices++;
      else if (inv.status === "OVERPAID") overpaidInvoices++;
      else if (inv.status === "CANCELLED") cancelledInvoices++;
    }

    let totalVerifiedCollected = 0n;
    let verifiedPaymentCount = 0;
    let unmatchedPaymentCount = 0;

    for (const p of payments) {
      if (p.verificationStatus === "VERIFIED") {
        verifiedPaymentCount++;
        totalVerifiedCollected += BigInt(p.amountStroops);
      } else if (p.verificationStatus === "UNMATCHED") {
        unmatchedPaymentCount++;
      }
    }

    let totalWithdrawn = 0n;
    for (const w of withdrawals) {
      if (w.status === "CONFIRMED") {
        totalWithdrawn += BigInt(w.amountStroops);
      }
    }

    return {
      totalInvoices: invoices.length,
      paidInvoices,
      pendingInvoices,
      partialInvoices,
      overpaidInvoices,
      cancelledInvoices,
      totalExpectedStroops: totalExpected.toString(),
      totalVerifiedCollectedStroops: totalVerifiedCollected.toString(),
      totalWithdrawnStroops: totalWithdrawn.toString(),
      verifiedPaymentCount,
      unmatchedPaymentCount,
    };
  }

  async consumeAuthNonce(nonce: string, expiresAtIso: string): Promise<boolean> {
    return this.withTx(async (client) => {
      await client.query("DELETE FROM used_auth_nonces WHERE expires_at < NOW()");
      const res = await client.query(
        `
        INSERT INTO used_auth_nonces (nonce, expires_at)
        VALUES ($1, $2)
        ON CONFLICT (nonce) DO NOTHING
        RETURNING nonce
        `,
        [nonce, expiresAtIso]
      );
      return (res.rowCount ?? 0) === 1;
    });
  }

  async acquireIndexerLock(ttlMs: number, ownerToken = "default"): Promise<boolean> {
    const res = await this.pool.query(
      `
      UPDATE indexer_state
      SET sync_locked_until = NOW() + ($1::bigint * INTERVAL '1 millisecond'),
          sync_lock_owner = $2
      WHERE id = 'default'
        AND (sync_locked_until IS NULL OR sync_locked_until < NOW())
      RETURNING id
      `,
      [ttlMs, ownerToken]
    );
    return (res.rowCount ?? 0) === 1;
  }

  async releaseIndexerLock(ownerToken?: string): Promise<void> {
    if (ownerToken) {
      await this.pool.query(
        "UPDATE indexer_state SET sync_locked_until = NULL, sync_lock_owner = NULL WHERE id = 'default' AND sync_lock_owner = $1",
        [ownerToken]
      );
    } else {
      await this.pool.query(
        "UPDATE indexer_state SET sync_locked_until = NULL, sync_lock_owner = NULL WHERE id = 'default'"
      );
    }
  }
}
