import type { InvoiceStatus } from "@orbitcollect/stellar-core";

export type PaymentVerificationStatus = "VERIFIED" | "UNMATCHED" | "REJECTED";
export type WithdrawalStatus = "CONFIRMED" | "FAILED";
export type StorageDriver = "postgres" | "sqlite";

export interface InvoiceRecord {
  id: string;
  referenceCode: string;
  customerLabel: string;
  description: string;
  expectedAmountStroops: string;
  receivedAmountStroops: string;
  assetCode: string;
  assetIssuer: string;
  tokenContractId: string;
  vaultContractId: string;
  muxedId: string;
  muxedAddress: string;
  status: InvoiceStatus;
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateInvoiceInput {
  referenceCode: string;
  customerLabel: string;
  description: string;
  expectedAmountStroops: bigint;
  assetCode: string;
  assetIssuer: string;
  tokenContractId: string;
  vaultContractId: string;
  muxedId?: bigint;
}

export interface PaymentRecord {
  id: string;
  eventId: string;
  txHash: string;
  ledger: number;
  ledgerClosedAt: string;
  fromAddress: string;
  toContractId: string;
  tokenContractId: string;
  toMuxedId: string | null;
  amountStroops: string;
  invoiceId: string | null;
  invoiceReferenceCode?: string | null;
  verificationStatus: PaymentVerificationStatus;
  verificationNotes: string | null;
  rawEventJson: string;
  createdAt: string;
}

export interface WithdrawalRecord {
  id: string;
  txHash: string;
  ledger: number;
  vaultContractId: string;
  tokenContractId: string;
  recipientAddress: string;
  amountStroops: string;
  status: WithdrawalStatus;
  createdAt: string;
}

export interface IndexerStateRecord {
  id: string;
  lastLedger: number;
  lastCursor: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface AuditLogRecord {
  id: string;
  entityType: string;
  entityId: string;
  action: string;
  detailsJson: string;
  createdAt: string;
}

export interface DashboardMetrics {
  totalInvoices: number;
  paidInvoices: number;
  pendingInvoices: number;
  partialInvoices: number;
  overpaidInvoices: number;
  cancelledInvoices: number;
  totalExpectedStroops: string;
  totalVerifiedCollectedStroops: string;
  totalWithdrawnStroops: string;
  verifiedPaymentCount: number;
  unmatchedPaymentCount: number;
}
