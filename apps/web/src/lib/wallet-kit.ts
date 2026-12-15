"use client";

import {
  Networks as SwkNetworks,
  StellarWalletsKit,
} from "@creit.tech/stellar-wallets-kit";
import { defaultModules } from "@creit.tech/stellar-wallets-kit/modules/utils";
import { Networks, TransactionBuilder, rpc as SorobanRpc } from "@stellar/stellar-sdk";

let initialized = false;

export function ensureWalletKitInitialized(): void {
  if (typeof window === "undefined") {
    throw new Error("StellarWalletsKit can only be used in the browser");
  }
  if (!initialized) {
    StellarWalletsKit.init({
      modules: defaultModules(),
      network: SwkNetworks.TESTNET,
    });
    initialized = true;
  }
}

export async function connectStellarWallet(): Promise<{
  address: string;
  walletName: string;
}> {
  ensureWalletKitInitialized();
  const { address } = await StellarWalletsKit.authModal();
  const walletName = StellarWalletsKit.selectedModule?.productName || "Stellar Wallet";
  return { address, walletName };
}

export async function disconnectStellarWallet(): Promise<void> {
  if (typeof window === "undefined" || !initialized) return;
  try {
    await StellarWalletsKit.disconnect();
  } catch {
    // Ignore disconnect errors if no active session
  }
}

export async function signStellarTransactionXdr(params: {
  unsignedTxXdr: string;
  address: string;
  networkPassphrase?: string;
}): Promise<string> {
  ensureWalletKitInitialized();
  const res = await StellarWalletsKit.signTransaction(params.unsignedTxXdr, {
    address: params.address,
    networkPassphrase: params.networkPassphrase || Networks.TESTNET,
  });
  return res.signedTxXdr;
}

export async function submitSignedXdrToRpc(params: {
  signedTxXdr: string;
  rpcUrl: string;
  networkPassphrase: string;
}): Promise<{ txHash: string; ledger: number }> {
  const server = new SorobanRpc.Server(params.rpcUrl);
  const tx = TransactionBuilder.fromXDR(params.signedTxXdr, params.networkPassphrase);
  const sent = await server.sendTransaction(tx);

  if (sent.status === "ERROR") {
    throw new Error(`RPC rejected transaction: ${JSON.stringify(sent)}`);
  }

  for (let i = 0; i < 30; i++) {
    const polled = await server.getTransaction(sent.hash);
    if (polled.status === SorobanRpc.Api.GetTransactionStatus.SUCCESS) {
      return { txHash: sent.hash, ledger: polled.ledger };
    }
    if (polled.status === SorobanRpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Transaction failed on Stellar Testnet: ${sent.hash}`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`Timed out confirming transaction ${sent.hash}`);
}
