import crypto from "node:crypto";
import type { ParsedSacTransferEvent } from "@orbitcollect/stellar-core";

export function generateSafeMuxedId(): bigint {
  // 48-bit random positive integer >= 100_000_000 (readable, collision-resistant, safe in SQLite/PG)
  const buf = crypto.randomBytes(6);
  const val = BigInt("0x" + buf.toString("hex"));
  return 100_000_000n + (val % 900_000_000_000n);
}

export function serializeRawEvent(event: ParsedSacTransferEvent): string {
  return JSON.stringify(event, (_key, v) =>
    typeof v === "bigint" ? v.toString() : v
  );
}
