import { Address, StrKey } from "@stellar/stellar-sdk";
import { MAX_UINT64 } from "./constants.js";

/**
 * Parses and validates a non-negative uint64 muxed ID.
 */
export function parseMuxedId(value: bigint | number | string): bigint {
  let id: bigint;
  if (typeof value === "bigint") {
    id = value;
  } else if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(`Invalid muxed ID number: ${value}`);
    }
    id = BigInt(value);
  } else if (typeof value === "string") {
    if (!/^\d+$/.test(value.trim())) {
      throw new Error(`Invalid muxed ID string: ${value}`);
    }
    id = BigInt(value.trim());
  } else {
    throw new Error("Unsupported muxed ID type");
  }

  if (id < 0n || id > MAX_UINT64) {
    throw new Error(`Muxed ID out of uint64 range: ${id.toString()}`);
  }
  return id;
}

/**
 * Generates a valid Protocol 30 W... muxed contract address from a C... contract ID
 * and a uint64 muxed ID (32-byte contract hash + 8-byte big-endian u64).
 */
export function encodeMuxedContractAddress(
  contractId: string,
  muxedId: bigint | number | string
): string {
  if (!StrKey.isValidContract(contractId)) {
    throw new Error(`Invalid Soroban contract ID: ${contractId}`);
  }
  const id = parseMuxedId(muxedId);
  const contractBytes = StrKey.decodeContract(contractId);
  const raw = new Uint8Array(40);
  raw.set(contractBytes.subarray(0, 32), 0);
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  view.setBigUint64(32, id, false);

  const encoded = StrKey.encodeMuxedContract(raw);
  if (!StrKey.isValidMuxedContract(encoded)) {
    throw new Error(`Failed to encode valid W... muxed contract address`);
  }
  return encoded;
}

/**
 * Decodes and validates a Protocol 30 W... muxed contract address into its base C...
 * contract ID and uint64 muxed ID.
 */
export function decodeMuxedContractAddress(wAddress: string): {
  contractId: string;
  muxedId: bigint;
} {
  if (!StrKey.isValidMuxedContract(wAddress)) {
    throw new Error(`Invalid muxed contract address (W...): ${wAddress}`);
  }
  const addr = new Address(wAddress);
  if (addr.type !== "muxedContract") {
    throw new Error(`Expected muxedContract address type, got ${addr.type}`);
  }
  const raw = StrKey.decodeMuxedContract(wAddress);
  if (raw.length !== 40) {
    throw new Error(`Unexpected decoded muxed contract length: ${raw.length}`);
  }
  const contractId = StrKey.encodeContract(raw.subarray(0, 32));
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const muxedId = view.getBigUint64(32, false);
  return { contractId, muxedId };
}

export function isValidMuxedContractAddress(wAddress: string): boolean {
  return StrKey.isValidMuxedContract(wAddress);
}

export function isValidStellarAccountAddress(address: string): boolean {
  return StrKey.isValidEd25519PublicKey(address);
}

export function isValidContractAddress(address: string): boolean {
  return StrKey.isValidContract(address);
}

/**
 * Converts a decimal USDC string (up to 7 decimal places) into exact stroops (bigint).
 * Avoids floating-point rounding bugs completely.
 */
export function usdcToStroops(amountStr: string): bigint {
  const trimmed = amountStr.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(trimmed)) {
    throw new Error(
      `Invalid USDC amount "${amountStr}". Use a positive decimal with up to 7 decimal places.`
    );
  }
  const [whole, frac = ""] = trimmed.split(".");
  const paddedFrac = frac.padEnd(7, "0");
  const stroops = BigInt(whole) * 10_000_000n + BigInt(paddedFrac);
  if (stroops <= 0n) {
    throw new Error("Amount must be greater than zero");
  }
  return stroops;
}

/**
 * Formats stroops (bigint or integer string) into a clean decimal USDC string.
 */
export function stroopsToUsdc(stroops: bigint | number | string, minDecimals = 2): string {
  const val = typeof stroops === "bigint" ? stroops : BigInt(stroops);
  const negative = val < 0n;
  const abs = negative ? -val : val;
  const whole = abs / 10_000_000n;
  const fracRaw = (abs % 10_000_000n).toString().padStart(7, "0");
  const trimmedFrac = fracRaw.replace(/0+$/, "");
  const frac = trimmedFrac.length >= minDecimals ? trimmedFrac : fracRaw.slice(0, minDecimals);
  return `${negative ? "-" : ""}${whole.toString()}.${frac}`;
}
