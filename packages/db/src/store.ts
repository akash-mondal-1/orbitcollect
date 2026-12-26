import type { ParsedSacTransferEvent } from "@orbitcollect/stellar-core";
import type {
  AuditLogRecord,
  CreateInvoiceInput,
  DashboardMetrics,
  IndexerStateRecord,
  InvoiceRecord,
  PaymentRecord,
  StorageDriver,
  WithdrawalRecord,
} from "./types.js";

export interface IngestTransferResult {
  outcome: "PROCESSED" | "DUPLICATE" | "UNMATCHED";
  payment: PaymentRecord;
  invoice: InvoiceRecord | null;
}

export interface OrbitStore {
  readonly driver: StorageDriver;
  init(): Promise<void>;
  close(): Promise<void>;

  createInvoice(input: CreateInvoiceInput): Promise<InvoiceRecord>;
  getInvoiceById(id: string): Promise<InvoiceRecord | null>;
  getInvoiceByMuxedId(muxedId: string): Promise<InvoiceRecord | null>;
  listInvoices(status?: string): Promise<InvoiceRecord[]>;
  cancelInvoice(id: string): Promise<InvoiceRecord>;

  ingestTransferEvent(event: ParsedSacTransferEvent): Promise<IngestTransferResult>;
  listPayments(limit?: number, invoiceId?: string): Promise<PaymentRecord[]>;

  recordWithdrawal(input: {
    txHash: string;
    ledger: number;
    vaultContractId: string;
    tokenContractId: string;
    recipientAddress: string;
    amountStroops: bigint;
  }): Promise<WithdrawalRecord>;
  listWithdrawals(limit?: number): Promise<WithdrawalRecord[]>;

  getIndexerState(): Promise<IndexerStateRecord>;
  updateIndexerState(
    patch: {
      lastLedger?: number;
      lastCursor?: string | null;
      lastSyncedAt?: string;
      lastError?: string | null;
    },
    expectedLockOwner?: string
  ): Promise<IndexerStateRecord>;

  listAuditLogs(limit?: number, entityId?: string): Promise<AuditLogRecord[]>;
  getDashboardMetrics(): Promise<DashboardMetrics>;

  consumeAuthNonce(nonce: string, expiresAtIso: string): Promise<boolean>;
  acquireIndexerLock(ttlMs: number, ownerToken?: string): Promise<boolean>;
  releaseIndexerLock(ownerToken?: string): Promise<void>;
}
