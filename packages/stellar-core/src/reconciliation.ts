export type InvoiceStatus =
  | "PENDING"
  | "PARTIAL"
  | "PAID"
  | "OVERPAID"
  | "CANCELLED";

export interface ReconciliationInput {
  expectedAmountStroops: bigint;
  previousReceivedStroops: bigint;
  incomingAmountStroops: bigint;
  currentStatus: InvoiceStatus;
}

export interface ReconciliationResult {
  newReceivedStroops: bigint;
  newStatus: InvoiceStatus;
  deltaFromExpectedStroops: bigint;
  note: string;
}

/**
 * Pure deterministic invoice reconciliation function.
 * - Marks PAID when cumulative verified receipts == expected amount.
 * - Marks PARTIAL when 0 < cumulative < expected (underpayment detection).
 * - Marks OVERPAID when cumulative > expected (overpayment detection).
 * - Preserves CANCELLED status while still tracking received funds and flagging a review note.
 */
export function reconcileInvoicePayment(
  input: ReconciliationInput
): ReconciliationResult {
  if (input.expectedAmountStroops <= 0n) {
    throw new Error("Expected amount must be positive");
  }
  if (input.incomingAmountStroops <= 0n) {
    throw new Error("Incoming amount must be positive");
  }

  const newReceivedStroops =
    input.previousReceivedStroops + input.incomingAmountStroops;
  const deltaFromExpectedStroops =
    newReceivedStroops - input.expectedAmountStroops;

  if (input.currentStatus === "CANCELLED") {
    return {
      newReceivedStroops,
      newStatus: "CANCELLED",
      deltaFromExpectedStroops,
      note: "Payment received for cancelled invoice; manual refund/review required.",
    };
  }

  if (deltaFromExpectedStroops < 0n) {
    return {
      newReceivedStroops,
      newStatus: "PARTIAL",
      deltaFromExpectedStroops,
      note: `Underpayment detected: short by ${(-deltaFromExpectedStroops).toString()} stroops.`,
    };
  }

  if (deltaFromExpectedStroops === 0n) {
    return {
      newReceivedStroops,
      newStatus: "PAID",
      deltaFromExpectedStroops: 0n,
      note: "Exact expected amount verified on-chain.",
    };
  }

  return {
    newReceivedStroops,
    newStatus: "OVERPAID",
    deltaFromExpectedStroops,
    note: `Overpayment detected: exceeded expected amount by ${deltaFromExpectedStroops.toString()} stroops.`,
  };
}
