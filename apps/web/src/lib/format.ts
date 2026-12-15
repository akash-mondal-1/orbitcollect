export function formatStroops(stroops: string | bigint | number, minDecimals = 2): string {
  const val = typeof stroops === "bigint" ? stroops : BigInt(stroops || "0");
  const neg = val < 0n;
  const abs = neg ? -val : val;
  const whole = abs / 10_000_000n;
  const fracRaw = (abs % 10_000_000n).toString().padStart(7, "0");
  const trimmed = fracRaw.replace(/0+$/, "");
  const frac = trimmed.length >= minDecimals ? trimmed : fracRaw.slice(0, minDecimals);
  return `${neg ? "-" : ""}${whole.toLocaleString("en-US")}.${frac}`;
}

export function truncateAddress(addr: string, start = 6, end = 6): string {
  if (!addr || addr.length <= start + end + 3) return addr;
  return `${addr.slice(0, start)}...${addr.slice(-end)}`;
}

export function stellarExpertTxUrl(txHash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${txHash}`;
}

export function stellarLabContractUrl(contractId: string): string {
  return `https://lab.stellar.org/r/testnet/contract/${contractId}`;
}

export function formatIsoDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
