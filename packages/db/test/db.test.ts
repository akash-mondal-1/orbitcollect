import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  STELLAR_TESTNET_DEFAULTS,
  type ParsedSacTransferEvent,
} from "@orbitcollect/stellar-core";
import { SqliteStore } from "../src/index.js";

const SAMPLE_PAYER = "GBKCF7LQJFWLZQW3UPSS77TSKYST4CKA2YLEW6KUYU3FH4X546CR6LSQ";

function makeEvent(overrides: Partial<ParsedSacTransferEvent> = {}): ParsedSacTransferEvent {
  return {
    eventId: `0006265282-0000000001-${Math.random().toString().slice(2, 10)}`,
    txHash: "e5cd4b2ae7abb631326c6c58a38b72d87c5457b735f858776e3a140918cee886",
    ledger: 6265282,
    ledgerClosedAt: "2026-12-15T15:54:00.000Z",
    transactionIndex: 1,
    operationIndex: 0,
    tokenContractId: STELLAR_TESTNET_DEFAULTS.usdcSacId,
    from: SAMPLE_PAYER,
    to: STELLAR_TESTNET_DEFAULTS.defaultVaultContractId,
    assetLabel: `USDC:${STELLAR_TESTNET_DEFAULTS.usdcIssuer}`,
    amountStroops: 12_500_000n,
    toMuxedId: 100001n,
    rawTopics: ["transfer"],
    rawValue: { amount: "12500000", to_muxed_id: "100001" },
    ...overrides,
  };
}

describe("SqliteStore Invoice, Idempotency & Reconciliation", () => {
  let store: SqliteStore;

  beforeEach(async () => {
    store = new SqliteStore(":memory:");
    await store.init();
  });

  afterEach(async () => {
    await store.close();
  });

  it("prevents duplicate muxed IDs and tracks partial -> paid -> overpaid idempotently", async () => {
    const inv = await store.createInvoice({
      referenceCode: "INV-2026-0001",
      customerLabel: "Acme Labs",
      description: "API Subscription",
      expectedAmountStroops: 25_000_000n,
      assetCode: STELLAR_TESTNET_DEFAULTS.usdcCode,
      assetIssuer: STELLAR_TESTNET_DEFAULTS.usdcIssuer,
      tokenContractId: STELLAR_TESTNET_DEFAULTS.usdcSacId,
      vaultContractId: STELLAR_TESTNET_DEFAULTS.defaultVaultContractId,
      muxedId: 100001n,
    });

    assert.equal(inv.status, "PENDING");
    assert.equal(inv.muxedAddress.startsWith("W"), true);

    await assert.rejects(() =>
      store.createInvoice({
        referenceCode: "INV-2026-0002",
        customerLabel: "Dup",
        description: "Dup muxed ID",
        expectedAmountStroops: 10_000_000n,
        assetCode: STELLAR_TESTNET_DEFAULTS.usdcCode,
        assetIssuer: STELLAR_TESTNET_DEFAULTS.usdcIssuer,
        tokenContractId: STELLAR_TESTNET_DEFAULTS.usdcSacId,
        vaultContractId: STELLAR_TESTNET_DEFAULTS.defaultVaultContractId,
        muxedId: 100001n,
      })
    );

    const ev1 = makeEvent({
      eventId: "ev-1",
      amountStroops: 10_000_000n,
      toMuxedId: 100001n,
    });
    const res1 = await store.ingestTransferEvent(ev1);
    assert.equal(res1.outcome, "PROCESSED");
    assert.equal(res1.invoice?.status, "PARTIAL");
    assert.equal(res1.invoice?.receivedAmountStroops, "10000000");

    // Replaying identical eventId must be a no-op duplicate
    const dup = await store.ingestTransferEvent(ev1);
    assert.equal(dup.outcome, "DUPLICATE");
    assert.equal(dup.invoice?.receivedAmountStroops, "10000000");

    const ev2 = makeEvent({
      eventId: "ev-2",
      amountStroops: 15_000_000n,
      toMuxedId: 100001n,
    });
    const res2 = await store.ingestTransferEvent(ev2);
    assert.equal(res2.outcome, "PROCESSED");
    assert.equal(res2.invoice?.status, "PAID");
    assert.equal(res2.invoice?.receivedAmountStroops, "25000000");

    const ev3 = makeEvent({
      eventId: "ev-3",
      amountStroops: 5_000_000n,
      toMuxedId: 100001n,
    });
    const res3 = await store.ingestTransferEvent(ev3);
    assert.equal(res3.outcome, "PROCESSED");
    assert.equal(res3.invoice?.status, "OVERPAID");
    assert.equal(res3.invoice?.receivedAmountStroops, "30000000");

    // Unmatched muxed ID is still logged cleanly
    const unmatched = await store.ingestTransferEvent(
      makeEvent({ eventId: "ev-4", toMuxedId: 999999n })
    );
    assert.equal(unmatched.outcome, "UNMATCHED");
    assert.equal(unmatched.payment.verificationStatus, "UNMATCHED");

    const metrics = await store.getDashboardMetrics();
    assert.equal(metrics.totalInvoices, 1);
    assert.equal(metrics.overpaidInvoices, 1);
    assert.equal(metrics.verifiedPaymentCount, 3);
    assert.equal(metrics.unmatchedPaymentCount, 1);
    assert.equal(metrics.totalVerifiedCollectedStroops, "30000000");
  });
});
