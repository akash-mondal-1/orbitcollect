import { rpc as SorobanRpc, scValToNative } from "@stellar/stellar-sdk";

export interface ParsedSacTransferEvent {
  eventId: string;
  txHash: string;
  ledger: number;
  ledgerClosedAt: string;
  transactionIndex: number;
  operationIndex: number;
  tokenContractId: string;
  from: string;
  to: string;
  assetLabel: string | null;
  amountStroops: bigint;
  toMuxedId: bigint | null;
  rawTopics: unknown[];
  rawValue: unknown;
}

function normalizeAddressString(val: unknown): string | null {
  if (typeof val === "string") return val;
  if (val && typeof val === "object" && "toString" in val) {
    return String(val);
  }
  return null;
}

/**
 * Parses a Soroban SAC `transfer` event according to Protocol 30 / CAP-84.
 *
 * SAC transfer events emit:
 *   topics: ["transfer", from: Address, to: Address, asset?: String]
 *   value:  i128 (if unmuxed) OR Map { amount: i128, to_muxed_id: u64 } (if muxed)
 */
export function parseSacTransferEvent(
  ev: SorobanRpc.Api.EventResponse
): ParsedSacTransferEvent | null {
  if (ev.type !== "contract" || !ev.contractId) {
    return null;
  }

  let topics: unknown[];
  let value: unknown;
  try {
    topics = ev.topic.map((t) => scValToNative(t));
    value = scValToNative(ev.value);
  } catch {
    return null;
  }

  const eventName = topics[0];
  if (eventName !== "transfer") {
    return null;
  }

  const from = normalizeAddressString(topics[1]);
  const to = normalizeAddressString(topics[2]);
  if (!from || !to) {
    return null;
  }

  const assetLabel = typeof topics[3] === "string" ? topics[3] : null;

  let amountStroops: bigint | null = null;
  let toMuxedId: bigint | null = null;

  if (typeof value === "bigint" || typeof value === "number") {
    amountStroops = BigInt(value);
  } else if (value instanceof Map) {
    const amt = value.get("amount");
    const mux = value.get("to_muxed_id");
    if (amt !== undefined && amt !== null) amountStroops = BigInt(amt);
    if (mux !== undefined && mux !== null) toMuxedId = BigInt(mux);
  } else if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    if (obj.amount !== undefined && obj.amount !== null) {
      amountStroops = BigInt(obj.amount as string | number | bigint);
    }
    if (obj.to_muxed_id !== undefined && obj.to_muxed_id !== null) {
      toMuxedId = BigInt(obj.to_muxed_id as string | number | bigint);
    }
  }

  if (amountStroops === null || amountStroops <= 0n) {
    return null;
  }

  return {
    eventId: ev.id,
    txHash: ev.txHash,
    ledger: ev.ledger,
    ledgerClosedAt: ev.ledgerClosedAt,
    transactionIndex: ev.transactionIndex,
    operationIndex: ev.operationIndex,
    tokenContractId: ev.contractId.contractId(),
    from,
    to,
    assetLabel,
    amountStroops,
    toMuxedId,
    rawTopics: topics,
    rawValue: value,
  };
}
