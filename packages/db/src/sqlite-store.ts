import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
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
    paidAt: row.paid_at ? String(row.paid_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapPaymentRow(row: Record<string, unknown>): PaymentRecord {
  return {
    id: String(row.id),
    eventId: String(row.event_id),
    txHash: String(row.tx_hash),
    ledger: Number(row.ledger),
    ledgerClosedAt: String(row.ledger_closed_at),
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
    createdAt: String(row.created_at),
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
    createdAt: String(row.created_at),
  };
}

export class SqliteStore implements OrbitStore {
  readonly driver = "sqlite" as const;
  private db: DatabaseSync | null = null;

  constructor(private readonly dbPath: string) {}

  private conn(): DatabaseSync {
    if (!this.db) {
      throw new Error("SqliteStore not initialized. Call init() first.");
    }
    return this.db;
  }

  async init(): Promise<void> {
    if (this.db) return;
    if (this.dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(path.resolve(this.dbPath)), { recursive: true });
    }
    const { DatabaseSync } = await import("node:sqlite");
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS invoices (
        id TEXT PRIMARY KEY,
        reference_code TEXT NOT NULL UNIQUE,
        customer_label TEXT NOT NULL,
        description TEXT NOT NULL,
        expected_amount_stroops TEXT NOT NULL,
        received_amount_stroops TEXT NOT NULL DEFAULT '0',
        asset_code TEXT NOT NULL DEFAULT 'USDC',
        asset_issuer TEXT NOT NULL,
        token_contract_id TEXT NOT NULL,
        vault_contract_id TEXT NOT NULL,
        muxed_id TEXT NOT NULL UNIQUE,
        muxed_address TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL CHECK (status IN ('PENDING','PARTIAL','PAID','OVERPAID','CANCELLED')),
        paid_at TEXT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(status);
      CREATE INDEX IF NOT EXISTS idx_invoices_created_at ON invoices(created_at DESC);

      CREATE TABLE IF NOT EXISTS payments (
        id TEXT PRIMARY KEY,
        event_id TEXT NOT NULL UNIQUE,
        tx_hash TEXT NOT NULL,
        ledger INTEGER NOT NULL,
        ledger_closed_at TEXT NOT NULL,
        from_address TEXT NOT NULL,
        to_contract_id TEXT NOT NULL,
        token_contract_id TEXT NOT NULL,
        to_muxed_id TEXT NULL,
        amount_stroops TEXT NOT NULL,
        invoice_id TEXT NULL REFERENCES invoices(id) ON DELETE SET NULL,
        verification_status TEXT NOT NULL CHECK (verification_status IN ('VERIFIED','UNMATCHED','REJECTED')),
        verification_notes TEXT NULL,
        raw_event_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_payments_invoice_id ON payments(invoice_id);
      CREATE INDEX IF NOT EXISTS idx_payments_ledger ON payments(ledger DESC);
      CREATE INDEX IF NOT EXISTS idx_payments_tx_hash ON payments(tx_hash);

      CREATE TABLE IF NOT EXISTS withdrawals (
        id TEXT PRIMARY KEY,
        tx_hash TEXT NOT NULL UNIQUE,
        ledger INTEGER NOT NULL,
        vault_contract_id TEXT NOT NULL,
        token_contract_id TEXT NOT NULL,
        recipient_address TEXT NOT NULL,
        amount_stroops TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('CONFIRMED','FAILED')),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS indexer_state (
        id TEXT PRIMARY KEY,
        last_ledger INTEGER NOT NULL DEFAULT 0,
        last_cursor TEXT NULL,
        last_synced_at TEXT NULL,
        last_error TEXT NULL,
        sync_locked_until TEXT NULL,
        sync_lock_owner TEXT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        action TEXT NOT NULL,
        details_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS used_auth_nonces (
        nonce TEXT PRIMARY KEY,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);

    const cols = this.db.prepare("PRAGMA table_info(indexer_state)").all() as Array<{
      name?: string;
    }>;
    if (!cols.some((c) => c.name === "sync_locked_until")) {
      this.db.exec("ALTER TABLE indexer_state ADD COLUMN sync_locked_until TEXT NULL;");
    }
    if (!cols.some((c) => c.name === "sync_lock_owner")) {
      this.db.exec("ALTER TABLE indexer_state ADD COLUMN sync_lock_owner TEXT NULL;");
    }

    this.db.exec(`
      INSERT OR IGNORE INTO indexer_state (id, last_ledger, last_cursor, last_synced_at, last_error, sync_locked_until, sync_lock_owner)
      VALUES ('default', 0, NULL, NULL, NULL, NULL, NULL);
    `);
  }

  async close(): Promise<void> {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  async createInvoice(input: CreateInvoiceInput): Promise<InvoiceRecord> {
    const db = this.conn();
    if (input.expectedAmountStroops <= 0n) {
      throw new Error("Expected amount must be positive");
    }

    const now = new Date().toISOString();
    let muxedId = input.muxedId ?? generateSafeMuxedId();

    for (let attempt = 0; attempt < 5; attempt++) {
      const existing = db
        .prepare("SELECT id FROM invoices WHERE muxed_id = ?")
        .get(muxedId.toString());
      if (!existing) break;
      if (input.muxedId !== undefined) {
        throw new Error(`Muxed ID ${muxedId.toString()} is already assigned to another invoice`);
      }
      muxedId = generateSafeMuxedId();
    }

    const muxedAddress = encodeMuxedContractAddress(input.vaultContractId, muxedId);
    const id = crypto.randomUUID();

    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare(`
        INSERT INTO invoices (
          id, reference_code, customer_label, description,
          expected_amount_stroops, received_amount_stroops,
          asset_code, asset_issuer, token_contract_id, vault_contract_id,
          muxed_id, muxed_address, status, paid_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, '0', ?, ?, ?, ?, ?, ?, 'PENDING', NULL, ?, ?)
      `).run(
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
        now,
        now
      );

      db.prepare(`
        INSERT INTO audit_logs (id, entity_type, entity_id, action, details_json, created_at)
        VALUES (?, 'INVOICE', ?, 'CREATED', ?, ?)
      `).run(
        crypto.randomUUID(),
        id,
        JSON.stringify({
          referenceCode: input.referenceCode,
          muxedId: muxedId.toString(),
          muxedAddress,
          expectedAmountStroops: input.expectedAmountStroops.toString(),
        }),
        now
      );

      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }

    const created = await this.getInvoiceById(id);
    if (!created) throw new Error("Failed to read created invoice");
    return created;
  }

  async getInvoiceById(id: string): Promise<InvoiceRecord | null> {
    const row = this.conn()
      .prepare("SELECT * FROM invoices WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return row ? mapInvoiceRow(row) : null;
  }

  async getInvoiceByMuxedId(muxedId: string): Promise<InvoiceRecord | null> {
    const row = this.conn()
      .prepare("SELECT * FROM invoices WHERE muxed_id = ?")
      .get(muxedId) as Record<string, unknown> | undefined;
    return row ? mapInvoiceRow(row) : null;
  }

  async listInvoices(status?: string): Promise<InvoiceRecord[]> {
    const db = this.conn();
    const rows = status
      ? (db
          .prepare("SELECT * FROM invoices WHERE status = ? ORDER BY created_at DESC")
          .all(status) as Record<string, unknown>[])
      : (db
          .prepare("SELECT * FROM invoices ORDER BY created_at DESC")
          .all() as Record<string, unknown>[]);
    return rows.map(mapInvoiceRow);
  }

  async cancelInvoice(id: string): Promise<InvoiceRecord> {
    const db = this.conn();
    const now = new Date().toISOString();
    const inv = await this.getInvoiceById(id);
    if (!inv) {
      throw new Error("Invoice not found");
    }
    if (inv.status === "PAID" || inv.status === "OVERPAID") {
      throw new Error(`Cannot cancel an invoice with status ${inv.status}`);
    }

    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("UPDATE invoices SET status = 'CANCELLED', updated_at = ? WHERE id = ?").run(
        now,
        id
      );
      db.prepare(`
        INSERT INTO audit_logs (id, entity_type, entity_id, action, details_json, created_at)
        VALUES (?, 'INVOICE', ?, 'CANCELLED', ?, ?)
      `).run(
        crypto.randomUUID(),
        id,
        JSON.stringify({ previousStatus: inv.status }),
        now
      );
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }

    return (await this.getInvoiceById(id))!;
  }

  async ingestTransferEvent(event: ParsedSacTransferEvent): Promise<IngestTransferResult> {
    const db = this.conn();
    const now = new Date().toISOString();

    db.exec("BEGIN IMMEDIATE");
    try {
      const existingPayment = db
        .prepare(`
          SELECT p.*, i.reference_code AS invoice_reference_code
          FROM payments p
          LEFT JOIN invoices i ON p.invoice_id = i.id
          WHERE p.event_id = ?
        `)
        .get(event.eventId) as Record<string, unknown> | undefined;

      if (existingPayment) {
        const inv = existingPayment.invoice_id
          ? (db
              .prepare("SELECT * FROM invoices WHERE id = ?")
              .get(String(existingPayment.invoice_id)) as Record<string, unknown> | undefined)
          : undefined;
        db.exec("COMMIT");
        return {
          outcome: "DUPLICATE",
          payment: mapPaymentRow(existingPayment),
          invoice: inv ? mapInvoiceRow(inv) : null,
        };
      }

      const muxedIdStr = event.toMuxedId !== null ? event.toMuxedId.toString() : null;
      const invoiceRow = muxedIdStr
        ? (db
            .prepare("SELECT * FROM invoices WHERE muxed_id = ?")
            .get(muxedIdStr) as Record<string, unknown> | undefined)
        : undefined;

      const paymentId = crypto.randomUUID();

      if (!invoiceRow) {
        const note =
          muxedIdStr === null
            ? "Transfer to base vault contract without a muxed ID (to_muxed_id missing)."
            : `No invoice found for muxed ID ${muxedIdStr}.`;

        db.prepare(`
          INSERT INTO payments (
            id, event_id, tx_hash, ledger, ledger_closed_at,
            from_address, to_contract_id, token_contract_id, to_muxed_id,
            amount_stroops, invoice_id, verification_status, verification_notes,
            raw_event_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'UNMATCHED', ?, ?, ?)
        `).run(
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
          now
        );

        db.prepare(`
          INSERT INTO audit_logs (id, entity_type, entity_id, action, details_json, created_at)
          VALUES (?, 'PAYMENT', ?, 'UNMATCHED_EVENT', ?, ?)
        `).run(
          crypto.randomUUID(),
          paymentId,
          JSON.stringify({
            eventId: event.eventId,
            txHash: event.txHash,
            toMuxedId: muxedIdStr,
            amountStroops: event.amountStroops.toString(),
            note,
          }),
          now
        );

        const inserted = db
          .prepare("SELECT * FROM payments WHERE id = ?")
          .get(paymentId) as Record<string, unknown>;
        db.exec("COMMIT");
        return {
          outcome: "UNMATCHED",
          payment: mapPaymentRow(inserted),
          invoice: null,
        };
      }

      const invoice = mapInvoiceRow(invoiceRow);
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

      db.prepare(`
        INSERT INTO payments (
          id, event_id, tx_hash, ledger, ledger_closed_at,
          from_address, to_contract_id, token_contract_id, to_muxed_id,
          amount_stroops, invoice_id, verification_status, verification_notes,
          raw_event_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'VERIFIED', ?, ?, ?)
      `).run(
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
        now
      );

      db.prepare(`
        UPDATE invoices
        SET received_amount_stroops = ?, status = ?, paid_at = ?, updated_at = ?
        WHERE id = ?
      `).run(
        reconciliation.newReceivedStroops.toString(),
        reconciliation.newStatus,
        paidAt,
        now,
        invoice.id
      );

      db.prepare(`
        INSERT INTO audit_logs (id, entity_type, entity_id, action, details_json, created_at)
        VALUES (?, 'INVOICE', ?, 'PAYMENT_RECONCILED', ?, ?)
      `).run(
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
        now
      );

      const insertedPayment = db
        .prepare(`
          SELECT p.*, i.reference_code AS invoice_reference_code
          FROM payments p
          LEFT JOIN invoices i ON p.invoice_id = i.id
          WHERE p.id = ?
        `)
        .get(paymentId) as Record<string, unknown>;
      const updatedInvoice = db
        .prepare("SELECT * FROM invoices WHERE id = ?")
        .get(invoice.id) as Record<string, unknown>;

      db.exec("COMMIT");
      return {
        outcome: "PROCESSED",
        payment: mapPaymentRow(insertedPayment),
        invoice: mapInvoiceRow(updatedInvoice),
      };
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }

  async listPayments(limit = 50, invoiceId?: string): Promise<PaymentRecord[]> {
    const db = this.conn();
    const rows = invoiceId
      ? (db
          .prepare(`
            SELECT p.*, i.reference_code AS invoice_reference_code
            FROM payments p
            LEFT JOIN invoices i ON p.invoice_id = i.id
            WHERE p.invoice_id = ?
            ORDER BY p.ledger DESC, p.created_at DESC
            LIMIT ?
          `)
          .all(invoiceId, limit) as Record<string, unknown>[])
      : (db
          .prepare(`
            SELECT p.*, i.reference_code AS invoice_reference_code
            FROM payments p
            LEFT JOIN invoices i ON p.invoice_id = i.id
            ORDER BY p.ledger DESC, p.created_at DESC
            LIMIT ?
          `)
          .all(limit) as Record<string, unknown>[]);
    return rows.map(mapPaymentRow);
  }

  async recordWithdrawal(input: {
    txHash: string;
    ledger: number;
    vaultContractId: string;
    tokenContractId: string;
    recipientAddress: string;
    amountStroops: bigint;
  }): Promise<WithdrawalRecord> {
    const db = this.conn();
    const existing = db
      .prepare("SELECT * FROM withdrawals WHERE tx_hash = ?")
      .get(input.txHash) as Record<string, unknown> | undefined;
    if (existing) {
      return mapWithdrawalRow(existing);
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare(`
        INSERT INTO withdrawals (
          id, tx_hash, ledger, vault_contract_id, token_contract_id,
          recipient_address, amount_stroops, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'CONFIRMED', ?)
      `).run(
        id,
        input.txHash,
        input.ledger,
        input.vaultContractId,
        input.tokenContractId,
        input.recipientAddress,
        input.amountStroops.toString(),
        now
      );

      db.prepare(`
        INSERT INTO audit_logs (id, entity_type, entity_id, action, details_json, created_at)
        VALUES (?, 'WITHDRAWAL', ?, 'CONFIRMED', ?, ?)
      `).run(
        crypto.randomUUID(),
        id,
        JSON.stringify({
          txHash: input.txHash,
          ledger: input.ledger,
          recipientAddress: input.recipientAddress,
          amountStroops: input.amountStroops.toString(),
        }),
        now
      );
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }

    const row = db
      .prepare("SELECT * FROM withdrawals WHERE id = ?")
      .get(id) as Record<string, unknown>;
    return mapWithdrawalRow(row);
  }

  async listWithdrawals(limit = 50): Promise<WithdrawalRecord[]> {
    const rows = this.conn()
      .prepare("SELECT * FROM withdrawals ORDER BY created_at DESC LIMIT ?")
      .all(limit) as Record<string, unknown>[];
    return rows.map(mapWithdrawalRow);
  }

  async getIndexerState(): Promise<IndexerStateRecord> {
    const row = this.conn()
      .prepare("SELECT * FROM indexer_state WHERE id = 'default'")
      .get() as Record<string, unknown>;
    return {
      id: String(row.id),
      lastLedger: Number(row.last_ledger),
      lastCursor: row.last_cursor ? String(row.last_cursor) : null,
      lastSyncedAt: row.last_synced_at ? String(row.last_synced_at) : null,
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
      ? this.conn()
          .prepare(`
            UPDATE indexer_state
            SET last_ledger = ?, last_cursor = ?, last_synced_at = ?, last_error = ?
            WHERE id = 'default' AND sync_lock_owner = ?
          `)
          .run(nextLedger, nextCursor, nextSyncedAt, nextError, expectedLockOwner)
      : this.conn()
          .prepare(`
            UPDATE indexer_state
            SET last_ledger = ?, last_cursor = ?, last_synced_at = ?, last_error = ?
            WHERE id = 'default'
          `)
          .run(nextLedger, nextCursor, nextSyncedAt, nextError);

    if (expectedLockOwner && Number(res.changes) === 0) {
      throw new Error("Indexer lease lost; refusing stale checkpoint write.");
    }

    return this.getIndexerState();
  }

  async listAuditLogs(limit = 50, entityId?: string): Promise<AuditLogRecord[]> {
    const db = this.conn();
    const rows = entityId
      ? (db
          .prepare(
            "SELECT * FROM audit_logs WHERE entity_id = ? ORDER BY created_at DESC LIMIT ?"
          )
          .all(entityId, limit) as Record<string, unknown>[])
      : (db
          .prepare("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?")
          .all(limit) as Record<string, unknown>[]);
    return rows.map((row) => ({
      id: String(row.id),
      entityType: String(row.entity_type),
      entityId: String(row.entity_id),
      action: String(row.action),
      detailsJson: String(row.details_json),
      createdAt: String(row.created_at),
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
    const db = this.conn();
    const nowIso = new Date().toISOString();
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("DELETE FROM used_auth_nonces WHERE expires_at < ?").run(nowIso);
      const res = db
        .prepare(
          "INSERT OR IGNORE INTO used_auth_nonces (nonce, expires_at, created_at) VALUES (?, ?, ?)"
        )
        .run(nonce, expiresAtIso, nowIso);
      db.exec("COMMIT");
      return Number(res.changes) === 1;
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }

  async acquireIndexerLock(ttlMs: number, ownerToken = "default"): Promise<boolean> {
    const db = this.conn();
    const nowIso = new Date().toISOString();
    const untilIso = new Date(Date.now() + ttlMs).toISOString();
    const res = db
      .prepare(
        `
        UPDATE indexer_state
        SET sync_locked_until = ?, sync_lock_owner = ?
        WHERE id = 'default'
          AND (sync_locked_until IS NULL OR sync_locked_until < ?)
      `
      )
      .run(untilIso, ownerToken, nowIso);
    return Number(res.changes) === 1;
  }

  async releaseIndexerLock(ownerToken?: string): Promise<void> {
    if (ownerToken) {
      this.conn()
        .prepare(
          "UPDATE indexer_state SET sync_locked_until = NULL, sync_lock_owner = NULL WHERE id = 'default' AND sync_lock_owner = ?"
        )
        .run(ownerToken);
    } else {
      this.conn()
        .prepare(
          "UPDATE indexer_state SET sync_locked_until = NULL, sync_lock_owner = NULL WHERE id = 'default'"
        )
        .run();
    }
  }
}
