import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  STELLAR_TESTNET_DEFAULTS,
  type ParsedSacTransferEvent,
} from "@orbitcollect/stellar-core";
import { PostgresStore, SqliteStore, type OrbitStore } from "../src/index.js";

const SAMPLE_PAYER = "GBKCF7LQJFWLZQW3UPSS77TSKYST4CKA2YLEW6KUYU3FH4X546CR6LSQ";
const SAMPLE_RECIPIENT = "GBZHERUI7KMISXENDTFLUZDUOF5F3YSUAGM2KGC3TJ2E7BLSGMY2PL5W";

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

function defineStoreTests(label: string, createStore: () => OrbitStore) {
  describe(`${label} Invoice, Idempotency, Concurrency & Auth Nonces`, () => {
    let store: OrbitStore;

    beforeEach(async () => {
      store = createStore();
      await store.init();
    });

    afterEach(async () => {
      await store.close();
    });

    it("prevents duplicate muxed IDs and tracks partial -> paid -> overpaid idempotently", async () => {
      const suffix = Math.random().toString(36).slice(2, 8);
      const muxId = 100_000n + BigInt(Math.floor(Math.random() * 800_000));

      const inv = await store.createInvoice({
        referenceCode: `INV-TEST-${suffix}`,
        customerLabel: "Acme Labs",
        description: "API Subscription",
        expectedAmountStroops: 25_000_000n,
        assetCode: STELLAR_TESTNET_DEFAULTS.usdcCode,
        assetIssuer: STELLAR_TESTNET_DEFAULTS.usdcIssuer,
        tokenContractId: STELLAR_TESTNET_DEFAULTS.usdcSacId,
        vaultContractId: STELLAR_TESTNET_DEFAULTS.defaultVaultContractId,
        muxedId: muxId,
      });

      assert.equal(inv.status, "PENDING");
      assert.equal(inv.muxedAddress.startsWith("W"), true);

      await assert.rejects(() =>
        store.createInvoice({
          referenceCode: `INV-DUP-${suffix}`,
          customerLabel: "Dup",
          description: "Dup muxed ID",
          expectedAmountStroops: 10_000_000n,
          assetCode: STELLAR_TESTNET_DEFAULTS.usdcCode,
          assetIssuer: STELLAR_TESTNET_DEFAULTS.usdcIssuer,
          tokenContractId: STELLAR_TESTNET_DEFAULTS.usdcSacId,
          vaultContractId: STELLAR_TESTNET_DEFAULTS.defaultVaultContractId,
          muxedId: muxId,
        })
      );

      const ev1 = makeEvent({
        eventId: `ev-1-${suffix}`,
        amountStroops: 10_000_000n,
        toMuxedId: muxId,
      });
      const res1 = await store.ingestTransferEvent(ev1);
      assert.equal(res1.outcome, "PROCESSED");
      assert.equal(res1.invoice?.status, "PARTIAL");
      assert.equal(res1.invoice?.receivedAmountStroops, "10000000");

      // Concurrent/duplicate replay of identical eventId must not double-credit
      const [dupA, dupB] = await Promise.all([
        store.ingestTransferEvent(ev1),
        store.ingestTransferEvent(ev1),
      ]);
      assert.equal(dupA.outcome, "DUPLICATE");
      assert.equal(dupB.outcome, "DUPLICATE");
      assert.equal(dupA.invoice?.receivedAmountStroops, "10000000");

      const ev2 = makeEvent({
        eventId: `ev-2-${suffix}`,
        amountStroops: 15_000_000n,
        toMuxedId: muxId,
      });
      const res2 = await store.ingestTransferEvent(ev2);
      assert.equal(res2.outcome, "PROCESSED");
      assert.equal(res2.invoice?.status, "PAID");
      assert.equal(res2.invoice?.receivedAmountStroops, "25000000");

      const ev3 = makeEvent({
        eventId: `ev-3-${suffix}`,
        amountStroops: 5_000_000n,
        toMuxedId: muxId,
      });
      const res3 = await store.ingestTransferEvent(ev3);
      assert.equal(res3.outcome, "PROCESSED");
      assert.equal(res3.invoice?.status, "OVERPAID");
      assert.equal(res3.invoice?.receivedAmountStroops, "30000000");

      const unmatched = await store.ingestTransferEvent(
        makeEvent({ eventId: `ev-4-${suffix}`, toMuxedId: 999999999n })
      );
      assert.equal(unmatched.outcome, "UNMATCHED");
      assert.equal(unmatched.payment.verificationStatus, "UNMATCHED");

      const wd = await store.recordWithdrawal({
        txHash: `wd-${suffix}`.padEnd(64, "a"),
        ledger: 6265304,
        vaultContractId: STELLAR_TESTNET_DEFAULTS.defaultVaultContractId,
        tokenContractId: STELLAR_TESTNET_DEFAULTS.usdcSacId,
        recipientAddress: SAMPLE_RECIPIENT,
        amountStroops: 10_000_000n,
      });
      assert.equal(wd.status, "CONFIRMED");

      const metrics = await store.getDashboardMetrics();
      assert.ok(metrics.totalInvoices >= 1);
      assert.ok(metrics.verifiedPaymentCount >= 3);
    });

    it("enforces single-use auth nonces and mutual exclusion on indexer lock", async () => {
      const nonce = `nonce-${Math.random().toString(36).slice(2)}`;
      const exp = new Date(Date.now() + 60_000).toISOString();

      assert.equal(await store.consumeAuthNonce(nonce, exp), true);
      assert.equal(await store.consumeAuthNonce(nonce, exp), false);

      const lock1 = await store.acquireIndexerLock(30_000, "worker-a");
      const lock2 = await store.acquireIndexerLock(30_000, "worker-b");
      assert.equal(lock1, true);
      assert.equal(lock2, false);

      // Stale / wrong owner cannot overwrite checkpoint or release active lock
      await assert.rejects(() =>
        store.updateIndexerState({ lastLedger: 999999 }, "worker-b")
      );
      await store.releaseIndexerLock("worker-b");
      assert.equal(await store.acquireIndexerLock(30_000, "worker-b"), false);

      // Valid owner updates and releases cleanly
      const updated = await store.updateIndexerState({ lastLedger: 12345 }, "worker-a");
      assert.equal(updated.lastLedger, 12345);
      await store.releaseIndexerLock("worker-a");

      const lock3 = await store.acquireIndexerLock(30_000, "worker-b");
      assert.equal(lock3, true);
      await store.releaseIndexerLock("worker-b");
    });
  });
}

defineStoreTests("SqliteStore", () => new SqliteStore(":memory:"));

const pgTestUrl = process.env.TEST_DATABASE_URL?.trim();
if (pgTestUrl) {
  defineStoreTests("PostgresStore", () => new PostgresStore(pgTestUrl));
}
