import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  Address,
  Keypair,
  StrKey,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";
import {
  STELLAR_TESTNET_DEFAULTS,
  decodeMuxedContractAddress,
  encodeMuxedContractAddress,
  hasVaultWithdrawInvocation,
  isValidMuxedContractAddress,
  parseSacTransferEvent,
  reconcileInvoicePayment,
  stroopsToUsdc,
  usdcToStroops,
} from "../src/index.js";

describe("Protocol 30 Muxed Contract Addresses", () => {
  const contractId = STELLAR_TESTNET_DEFAULTS.defaultVaultContractId;

  it("encodes and decodes W... addresses with uint64 IDs accurately", () => {
    const ids = [0n, 1n, 100001n, 9876543210123n, 18446744073709551615n];
    for (const id of ids) {
      const wAddr = encodeMuxedContractAddress(contractId, id);
      assert.equal(wAddr.startsWith("W"), true);
      assert.equal(isValidMuxedContractAddress(wAddr), true);

      const decoded = decodeMuxedContractAddress(wAddr);
      assert.equal(decoded.contractId, contractId);
      assert.equal(decoded.muxedId, id);
    }
  });

  it("rejects invalid contract IDs and out-of-range muxed IDs", () => {
    assert.throws(() => encodeMuxedContractAddress("NOT_A_CONTRACT", 1n));
    assert.throws(() => encodeMuxedContractAddress(contractId, -1n));
    assert.throws(() =>
      encodeMuxedContractAddress(contractId, 18446744073709551616n)
    );
    assert.equal(isValidMuxedContractAddress(contractId), false);
  });
});

describe("USDC Stroop Conversion", () => {
  it("converts decimal strings to stroops without floating point drift", () => {
    assert.equal(usdcToStroops("1"), 10_000_000n);
    assert.equal(usdcToStroops("1.25"), 12_500_000n);
    assert.equal(usdcToStroops("0.0000001"), 1n);
    assert.equal(stroopsToUsdc(12_500_000n), "1.25");
    assert.equal(stroopsToUsdc(1n), "0.0000001");
    assert.throws(() => usdcToStroops("0"));
    assert.throws(() => usdcToStroops("-5"));
    assert.throws(() => usdcToStroops("1.12345678"));
  });
});

describe("SAC Transfer Event Parsing", () => {
  it("extracts to_muxed_id and amount from muxed SAC transfer event", () => {
    const from = Keypair.random().publicKey();
    const to = STELLAR_TESTNET_DEFAULTS.defaultVaultContractId;
    const token = STELLAR_TESTNET_DEFAULTS.usdcSacId;

    const mapVal = xdr.ScVal.scvMap([
      new xdr.ScMapEntry({
        key: nativeToScVal("amount", { type: "symbol" }),
        val: nativeToScVal(25_000_000n, { type: "i128" }),
      }),
      new xdr.ScMapEntry({
        key: nativeToScVal("to_muxed_id", { type: "symbol" }),
        val: nativeToScVal(100002n, { type: "u64" }),
      }),
    ]);

    const parsed = parseSacTransferEvent({
      id: "0006265284-0000000001-0000000001",
      type: "contract",
      ledger: 6265284,
      ledgerClosedAt: "2026-12-15T15:54:00Z",
      transactionIndex: 1,
      operationIndex: 0,
      txHash: "5121706a203cbb6f2c50aa7280a4d4024dfe9238c84cbfe73e8ef24b5f24c642",
      contractId: { contractId: () => token } as never,
      topic: [
        nativeToScVal("transfer", { type: "symbol" }),
        new Address(from).toScVal(),
        new Address(to).toScVal(),
        nativeToScVal("USDC:GBBD...", { type: "string" }),
      ],
      value: mapVal,
    });

    assert.ok(parsed);
    assert.equal(parsed.from, from);
    assert.equal(parsed.to, to);
    assert.equal(parsed.amountStroops, 25_000_000n);
    assert.equal(parsed.toMuxedId, 100002n);
  });

  it("handles unmuxed i128 transfer events with toMuxedId = null", () => {
    const from = Keypair.random().publicKey();
    const to = STELLAR_TESTNET_DEFAULTS.defaultVaultContractId;
    const token = STELLAR_TESTNET_DEFAULTS.usdcSacId;

    const parsed = parseSacTransferEvent({
      id: "0006265285-0000000001-0000000001",
      type: "contract",
      ledger: 6265285,
      ledgerClosedAt: "2026-12-15T15:54:05Z",
      transactionIndex: 1,
      operationIndex: 0,
      txHash: "abc123",
      contractId: { contractId: () => token } as never,
      topic: [
        nativeToScVal("transfer", { type: "symbol" }),
        new Address(from).toScVal(),
        new Address(to).toScVal(),
      ],
      value: nativeToScVal(10_000_000n, { type: "i128" }),
    });

    assert.ok(parsed);
    assert.equal(parsed.amountStroops, 10_000_000n);
    assert.equal(parsed.toMuxedId, null);
  });
});

describe("Invoice Reconciliation Engine", () => {
  it("handles exact payment, underpayment, cumulative completion, and overpayment", () => {
    const partial = reconcileInvoicePayment({
      expectedAmountStroops: 50_000_000n,
      previousReceivedStroops: 0n,
      incomingAmountStroops: 20_000_000n,
      currentStatus: "PENDING",
    });
    assert.equal(partial.newStatus, "PARTIAL");
    assert.equal(partial.newReceivedStroops, 20_000_000n);

    const paid = reconcileInvoicePayment({
      expectedAmountStroops: 50_000_000n,
      previousReceivedStroops: partial.newReceivedStroops,
      incomingAmountStroops: 30_000_000n,
      currentStatus: partial.newStatus,
    });
    assert.equal(paid.newStatus, "PAID");
    assert.equal(paid.newReceivedStroops, 50_000_000n);

    const overpaid = reconcileInvoicePayment({
      expectedAmountStroops: 50_000_000n,
      previousReceivedStroops: paid.newReceivedStroops,
      incomingAmountStroops: 5_000_000n,
      currentStatus: paid.newStatus,
    });
    assert.equal(overpaid.newStatus, "OVERPAID");
    assert.equal(overpaid.deltaFromExpectedStroops, 5_000_000n);
  });
});

describe("Withdrawal Transaction Envelope Verification", () => {
  it("accepts withdraw invocation on expected vault contract and rejects unrelated invocations", () => {
    const vaultId = STELLAR_TESTNET_DEFAULTS.defaultVaultContractId;
    const otherContractId = STELLAR_TESTNET_DEFAULTS.usdcSacId;
    const vaultBytes = StrKey.decodeContract(vaultId);
    const otherBytes = StrKey.decodeContract(otherContractId);

    const validEnvelope = {
      v1: {
        tx: {
          operations: [
            {
              body: {
                invokeHostFunctionOp: {
                  hostFunction: {
                    invokeContract: {
                      contractAddress: { contractId: vaultBytes },
                      functionName: "withdraw",
                    },
                  },
                },
              },
            },
          ],
        },
      },
    };

    const wrongFnEnvelope = {
      v1: {
        tx: {
          operations: [
            {
              body: {
                invokeHostFunctionOp: {
                  hostFunction: {
                    invokeContract: {
                      contractAddress: { contractId: vaultBytes },
                      functionName: "balance",
                    },
                  },
                },
              },
            },
          ],
        },
      },
    };

    const wrongContractEnvelope = {
      v1: {
        tx: {
          operations: [
            {
              body: {
                invokeHostFunctionOp: {
                  hostFunction: {
                    invokeContract: {
                      contractAddress: { contractId: otherBytes },
                      functionName: "withdraw",
                    },
                  },
                },
              },
            },
          ],
        },
      },
    };

    assert.equal(hasVaultWithdrawInvocation(validEnvelope, vaultId), true);
    assert.equal(
      hasVaultWithdrawInvocation(
        {
          v1: {
            tx: {
              operations: [
                {
                  body: {
                    invokeHostFunctionOp: {
                      hostFunction: {
                        invokeContract: {
                          contractAddress: { contractId: vaultBytes },
                          functionName: { toString: () => "withdraw" },
                        },
                      },
                    },
                  },
                },
              ],
            },
          },
        },
        vaultId
      ),
      true
    );
    assert.equal(hasVaultWithdrawInvocation(wrongFnEnvelope, vaultId), false);
    assert.equal(hasVaultWithdrawInvocation(wrongContractEnvelope, vaultId), false);
  });
});
