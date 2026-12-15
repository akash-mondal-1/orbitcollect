import fs from "node:fs";
import path from "node:path";
import {
  Address,
  Asset,
  Contract,
  Horizon,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc as SorobanRpc,
  scValToNative,
} from "@stellar/stellar-sdk";

function packMuxedContractBytes(contractBytes, muxId) {
  const buf = Buffer.alloc(40);
  Buffer.from(contractBytes).copy(buf, 0, 0, 32);
  buf.writeBigUInt64BE(BigInt(muxId), 32);
  return buf;
}

function unpackMuxedContractBytes(raw) {
  const buf = Buffer.from(raw);
  if (buf.length !== 40) {
    throw new Error(`Expected 40 bytes for muxed contract, got ${buf.length}`);
  }
  return {
    contractId: buf.subarray(0, 32),
    id: buf.readBigUInt64BE(32),
  };
}

const RPC_URL = "https://soroban-testnet.stellar.org";
const HORIZON_URL = "https://horizon-testnet.stellar.org";
const FRIENDBOT_URL = "https://friendbot.stellar.org";
const NETWORK_PASSPHRASE = Networks.TESTNET;

// Official Circle / Stellar Testnet USDC
const USDC_CODE = "USDC";
const USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const USDC_SAC_ID = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

const SECRETS_DIR = path.resolve("secrets");
const STATE_FILE = path.join(SECRETS_DIR, "spike-state.json");

function loadOrCreateState() {
  fs.mkdirSync(SECRETS_DIR, { recursive: true });
  if (fs.existsSync(STATE_FILE)) {
    return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  }
  const merchant = Keypair.random();
  const payer = Keypair.random();
  const state = {
    merchantPublic: merchant.publicKey(),
    merchantSecret: merchant.secret(),
    payerPublic: payer.publicKey(),
    payerSecret: payer.secret(),
    contractId: process.env.VAULT_CONTRACT_ID || null,
  };
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
  return state;
}

function saveState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

async function ensureFriendbotFunded(horizon, publicKey) {
  try {
    await horizon.loadAccount(publicKey);
    console.log(`Account ${publicKey} already exists on Testnet.`);
  } catch {
    console.log(`Funding ${publicKey} via Friendbot...`);
    const res = await fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(publicKey)}`);
    if (!res.ok) {
      throw new Error(`Friendbot failed (${res.status}): ${await res.text()}`);
    }
    console.log(`Funded ${publicKey}.`);
  }
}

async function withRetry(fn, retries = 3) {
  for (let i = 0; i < retries; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i === retries - 1) throw err;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

async function getUsdcBalance(horizon, publicKey) {
  const acc = await withRetry(() => horizon.loadAccount(publicKey));
  const line = acc.balances.find(
    (b) => b.asset_code === USDC_CODE && b.asset_issuer === USDC_ISSUER
  );
  return line ? parseFloat(line.balance) : null;
}

async function ensureUsdcTrustline(horizon, keypair) {
  const bal = await getUsdcBalance(horizon, keypair.publicKey());
  if (bal !== null) {
    console.log(`Account ${keypair.publicKey()} already has USDC trustline (balance: ${bal}).`);
    return;
  }
  console.log(`Adding USDC trustline for ${keypair.publicKey()}...`);
  const account = await horizon.loadAccount(keypair.publicKey());
  const usdc = new Asset(USDC_CODE, USDC_ISSUER);
  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(Operation.changeTrust({ asset: usdc }))
    .setTimeout(60)
    .build();
  tx.sign(keypair);
  const res = await horizon.submitTransaction(tx);
  console.log(`Trustline tx succeeded: ${res.hash}`);
}

async function ensureTestnetUsdc(horizon, keypair, minUsdc = 5) {
  const bal = (await getUsdcBalance(horizon, keypair.publicKey())) ?? 0;
  if (bal >= minUsdc) {
    console.log(`Payer already holds ${bal} Testnet USDC.`);
    return;
  }
  console.log(`Acquiring 10 Testnet USDC via Testnet SDEX pathPaymentStrictReceive (XLM -> USDC)...`);
  const account = await horizon.loadAccount(keypair.publicKey());
  const usdc = new Asset(USDC_CODE, USDC_ISSUER);
  const tx = new TransactionBuilder(account, {
    fee: "200000",
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax: "100",
        destination: keypair.publicKey(),
        destAsset: usdc,
        destAmount: "10",
        path: [],
      })
    )
    .setTimeout(60)
    .build();
  tx.sign(keypair);
  const res = await horizon.submitTransaction(tx);
  const newBal = await getUsdcBalance(horizon, keypair.publicKey());
  console.log(`SDEX swap succeeded (${res.hash}). Payer USDC balance: ${newBal}`);
}

async function submitSorobanTx(rpcServer, signerKeypair, tx) {
  const prepared = await rpcServer.prepareTransaction(tx);
  prepared.sign(signerKeypair);
  const sent = await rpcServer.sendTransaction(prepared);
  if (sent.status === "ERROR") {
    throw new Error(`sendTransaction ERROR: ${JSON.stringify(sent)}`);
  }
  for (let i = 0; i < 30; i++) {
    const polled = await rpcServer.getTransaction(sent.hash);
    if (polled.status === SorobanRpc.Api.GetTransactionStatus.SUCCESS) {
      return polled;
    }
    if (polled.status === SorobanRpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Transaction FAILED: ${sent.hash}`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`Timed out waiting for tx ${sent.hash}`);
}

function parseSacTransferEvent(ev) {
  const topics = ev.topic.map((t) => scValToNative(t));
  const value = scValToNative(ev.value);
  const fnName = topics[0];
  let amount = null;
  let toMuxedId = null;

  if (typeof value === "bigint" || typeof value === "number") {
    amount = BigInt(value);
  } else if (value && typeof value === "object") {
    if ("amount" in value) amount = BigInt(value.amount);
    if ("to_muxed_id" in value && value.to_muxed_id !== undefined && value.to_muxed_id !== null) {
      toMuxedId = BigInt(value.to_muxed_id);
    }
  }

  return {
    id: ev.id,
    ledger: ev.ledger,
    ledgerClosedAt: ev.ledgerClosedAt,
    txHash: ev.txHash,
    contractId: ev.contractId?.contractId(),
    eventName: fnName,
    from: topics[1] ?? null,
    to: topics[2] ?? null,
    asset: topics[3] ?? null,
    amount,
    toMuxedId,
  };
}

async function main() {
  const state = loadOrCreateState();
  if (process.env.VAULT_CONTRACT_ID) {
    state.contractId = process.env.VAULT_CONTRACT_ID;
    saveState(state);
  }

  const horizon = new Horizon.Server(HORIZON_URL);
  const rpcServer = new SorobanRpc.Server(RPC_URL);

  const merchantKp = Keypair.fromSecret(state.merchantSecret);
  const payerKp = Keypair.fromSecret(state.payerSecret);

  console.log("=== ORBITCOLLECT FEASIBILITY SPIKE ===");
  console.log("Merchant public key:", merchantKp.publicKey());
  console.log("Payer public key:   ", payerKp.publicKey());
  console.log("USDC SAC Contract:  ", USDC_SAC_ID);

  await ensureFriendbotFunded(horizon, merchantKp.publicKey());
  await ensureFriendbotFunded(horizon, payerKp.publicKey());
  await ensureUsdcTrustline(horizon, merchantKp);
  await ensureUsdcTrustline(horizon, payerKp);
  await ensureTestnetUsdc(horizon, payerKp, 5);

  if (!state.contractId) {
    console.log("\nNo VAULT_CONTRACT_ID set yet. Deploy the contract with owner =", merchantKp.publicKey());
    console.log("Then re-run with VAULT_CONTRACT_ID=<C...> node run-spike.mjs");
    return;
  }

  const contractId = state.contractId;
  const usdcContract = new Contract(USDC_SAC_ID);
  const amount1 = 12500000n; // 1.2500000 USDC
  const amount2 = 25000000n; // 2.5000000 USDC
  console.log("\n--- TEST A: Protocol 30 Muxed Contract Address Generation ---");
  const contractBytes = StrKey.decodeContract(contractId);
  const muxId1 = 100001n;
  const muxId2 = 100002n;

  const wAddr1 = StrKey.encodeMuxedContract(packMuxedContractBytes(contractBytes, muxId1));
  const wAddr2 = StrKey.encodeMuxedContract(packMuxedContractBytes(contractBytes, muxId2));

  for (const [label, wAddr, expectedId] of [
    ["Invoice #100001", wAddr1, muxId1],
    ["Invoice #100002", wAddr2, muxId2],
  ]) {
    const isValid = StrKey.isValidMuxedContract(wAddr);
    const addrObj = new Address(wAddr);
    const unpacked = unpackMuxedContractBytes(StrKey.decodeMuxedContract(wAddr));
    const decodedContract = StrKey.encodeContract(unpacked.contractId);
    console.log(`${label}: ${wAddr}`);
    console.log(`  StrKey.isValidMuxedContract = ${isValid}`);
    console.log(`  Address.type = ${addrObj.type}`);
    console.log(`  Decoded base contract = ${decodedContract} (matches: ${decodedContract === contractId})`);
    console.log(`  Decoded muxed ID = ${unpacked.id} (matches: ${unpacked.id === expectedId})`);
    if (!isValid || addrObj.type !== "muxedContract" || decodedContract !== contractId || unpacked.id !== expectedId) {
      throw new Error(`Muxed address round-trip failed for ${label}`);
    }
  }

  const withdrawOnly = process.argv.includes("--withdraw-only");
  let res1, res2;
  if (!withdrawOnly) {
    console.log("\n--- TEST B: Real Testnet USDC Payments to W... Addresses ---");
    const payerAcc1 = await rpcServer.getAccount(payerKp.publicKey());
    const tx1 = new TransactionBuilder(payerAcc1, {
      fee: "100000",
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(
        usdcContract.call(
          "transfer",
          new Address(payerKp.publicKey()).toScVal(),
          new Address(wAddr1).toScVal(),
          nativeToScVal(amount1, { type: "i128" })
        )
      )
      .setTimeout(60)
      .build();
    res1 = await submitSorobanTx(rpcServer, payerKp, tx1);
    console.log(`Payment 1 (1.25 USDC -> ${wAddr1}) SUCCESS:`);
    console.log(`  txHash = ${res1.txHash}, ledger = ${res1.ledger}`);

    const payerAcc2 = await rpcServer.getAccount(payerKp.publicKey());
    const tx2 = new TransactionBuilder(payerAcc2, {
      fee: "100000",
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(
        usdcContract.call(
          "transfer",
          new Address(payerKp.publicKey()).toScVal(),
          new Address(wAddr2).toScVal(),
          nativeToScVal(amount2, { type: "i128" })
        )
      )
      .setTimeout(60)
      .build();
    res2 = await submitSorobanTx(rpcServer, payerKp, tx2);
    console.log(`Payment 2 (2.50 USDC -> ${wAddr2}) SUCCESS:`);
    console.log(`  txHash = ${res2.txHash}, ledger = ${res2.ledger}`);

    console.log("\n--- TEST C: SAC Transfer Event Extraction & Attribution ---");
    const startLedger = Math.min(res1.ledger, res2.ledger);
    const eventsRes = await rpcServer.getEvents({
      startLedger,
      filters: [
        {
          type: "contract",
          contractIds: [USDC_SAC_ID],
          topics: [
            [
              nativeToScVal("transfer", { type: "symbol" }).toXDR("base64"),
              "*",
              new Address(contractId).toScVal().toXDR("base64"),
              "*",
            ],
          ],
        },
      ],
      limit: 50,
    });

    console.log(`Fetched ${eventsRes.events.length} matching SAC transfer events starting at ledger ${startLedger}:`);
    const parsedEvents = eventsRes.events.map(parseSacTransferEvent);
    for (const pe of parsedEvents) {
      console.log(" ", {
        txHash: pe.txHash,
        ledger: pe.ledger,
        from: pe.from,
        to: pe.to,
        amount: pe.amount?.toString(),
        toMuxedId: pe.toMuxedId?.toString(),
      });
    }

    const ev1 = parsedEvents.find((e) => e.txHash === res1.txHash && e.toMuxedId === muxId1);
    const ev2 = parsedEvents.find((e) => e.txHash === res2.txHash && e.toMuxedId === muxId2);
    if (!ev1 || !ev2) {
      throw new Error("Could not match both muxed transfer events via getEvents!");
    }
    console.log("Verified: both muxed transfer events matched base contract + distinct to_muxed_id!");
  }

  console.log("\n--- TEST D: Vault Custody & Owner-Authorized Withdrawal ---");
  const vaultContract = new Contract(contractId);
  const balSimAcc = await rpcServer.getAccount(merchantKp.publicKey());
  const balTx = new TransactionBuilder(balSimAcc, {
    fee: "100000",
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(vaultContract.call("balance", new Address(USDC_SAC_ID).toScVal()))
    .setTimeout(30)
    .build();
  const balSim = await rpcServer.simulateTransaction(balTx);
  const vaultUsdcBefore = scValToNative(balSim.result.retval);
  console.log(`Vault USDC balance before withdrawal: ${vaultUsdcBefore} stroops (${Number(vaultUsdcBefore) / 1e7} USDC)`);

  const merchantUsdcBefore = await getUsdcBalance(horizon, merchantKp.publicKey());
  const withdrawAmount = 10000000n; // 1.0000000 USDC
  const merchAcc = await rpcServer.getAccount(merchantKp.publicKey());
  const withdrawTx = new TransactionBuilder(merchAcc, {
    fee: "100000",
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      vaultContract.call(
        "withdraw",
        new Address(USDC_SAC_ID).toScVal(),
        new Address(merchantKp.publicKey()).toScVal(),
        nativeToScVal(withdrawAmount, { type: "i128" })
      )
    )
    .setTimeout(60)
    .build();
  const withdrawRes = await submitSorobanTx(rpcServer, merchantKp, withdrawTx);
  console.log(`Withdrawal (1.00 USDC -> ${merchantKp.publicKey()}) SUCCESS:`);
  console.log(`  txHash = ${withdrawRes.txHash}, ledger = ${withdrawRes.ledger}`);

  const balSimAfterAcc = await rpcServer.getAccount(merchantKp.publicKey());
  const balAfterTx = new TransactionBuilder(balSimAfterAcc, {
    fee: "100000",
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(vaultContract.call("balance", new Address(USDC_SAC_ID).toScVal()))
    .setTimeout(30)
    .build();
  const balSimAfter = await rpcServer.simulateTransaction(balAfterTx);
  const vaultUsdcAfter = scValToNative(balSimAfter.result.retval);
  const merchantUsdcAfter = await getUsdcBalance(horizon, merchantKp.publicKey());

  console.log(`Vault USDC balance after withdrawal: ${vaultUsdcAfter} stroops (${Number(vaultUsdcAfter) / 1e7} USDC)`);
  console.log(`Merchant USDC balance: ${merchantUsdcBefore} -> ${merchantUsdcAfter}`);
}

main().catch((err) => {
  console.error("SPIKE FAILED:", err);
  process.exit(1);
});
