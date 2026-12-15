import fs from "node:fs";
import path from "node:path";
import {
  Address,
  Asset,
  Contract,
  Horizon,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc as SorobanRpc,
} from "@stellar/stellar-sdk";
import {
  STELLAR_TESTNET_DEFAULTS,
  decodeMuxedContractAddress,
  usdcToStroops,
} from "@orbitcollect/stellar-core";

const PAYER_FILE = path.resolve(process.cwd(), "data", "testnet-payer.secret.json");

function loadOrCreatePayer() {
  fs.mkdirSync(path.dirname(PAYER_FILE), { recursive: true });
  if (fs.existsSync(PAYER_FILE)) {
    const saved = JSON.parse(fs.readFileSync(PAYER_FILE, "utf8"));
    return Keypair.fromSecret(saved.secret);
  }
  const kp = Keypair.random();
  fs.writeFileSync(
    PAYER_FILE,
    JSON.stringify({ publicKey: kp.publicKey(), secret: kp.secret() }, null, 2)
  );
  return kp;
}

async function main() {
  const [, , wAddress, amountUsdc] = process.argv;
  if (!wAddress || !amountUsdc) {
    console.error("Usage: npm run pay:testnet -- <W_MUXED_ADDRESS> <AMOUNT_USDC>");
    process.exit(1);
  }

  const decoded = decodeMuxedContractAddress(wAddress);
  const amountStroops = usdcToStroops(amountUsdc);

  const horizon = new Horizon.Server(STELLAR_TESTNET_DEFAULTS.horizonUrl);
  const rpcServer = new SorobanRpc.Server(STELLAR_TESTNET_DEFAULTS.rpcUrl);
  const payer = loadOrCreatePayer();

  console.log(`Payer account: ${payer.publicKey()}`);
  console.log(`Target W...:   ${wAddress}`);
  console.log(`Base Contract: ${decoded.contractId}`);
  console.log(`Muxed ID:      ${decoded.muxedId.toString()}`);
  console.log(`Amount:        ${amountUsdc} USDC (${amountStroops.toString()} stroops)`);

  try {
    await horizon.loadAccount(payer.publicKey());
  } catch {
    console.log("Funding Testnet payer via Friendbot...");
    const res = await fetch(
      `${STELLAR_TESTNET_DEFAULTS.friendbotUrl}?addr=${encodeURIComponent(payer.publicKey())}`
    );
    if (!res.ok) throw new Error(`Friendbot failed: ${res.status}`);
  }

  const usdcAsset = new Asset(
    STELLAR_TESTNET_DEFAULTS.usdcCode,
    STELLAR_TESTNET_DEFAULTS.usdcIssuer
  );

  let acc = await horizon.loadAccount(payer.publicKey());
  let usdcLine = acc.balances.find(
    (b) =>
      b.asset_code === STELLAR_TESTNET_DEFAULTS.usdcCode &&
      b.asset_issuer === STELLAR_TESTNET_DEFAULTS.usdcIssuer
  );

  if (!usdcLine) {
    console.log("Adding Testnet USDC trustline...");
    const trustTx = new TransactionBuilder(acc, {
      fee: "100000",
      networkPassphrase: STELLAR_TESTNET_DEFAULTS.networkPassphrase,
    })
      .addOperation(Operation.changeTrust({ asset: usdcAsset }))
      .setTimeout(60)
      .build();
    trustTx.sign(payer);
    await horizon.submitTransaction(trustTx);
    acc = await horizon.loadAccount(payer.publicKey());
    usdcLine = acc.balances.find(
      (b) =>
        b.asset_code === STELLAR_TESTNET_DEFAULTS.usdcCode &&
        b.asset_issuer === STELLAR_TESTNET_DEFAULTS.usdcIssuer
    );
  }

  const currentUsdc = usdcLine ? parseFloat(usdcLine.balance) : 0;
  const neededUsdc = parseFloat(amountUsdc);
  if (currentUsdc < neededUsdc) {
    const swapTarget = Math.max(10, Math.ceil(neededUsdc + 5)).toFixed(7);
    console.log(`Acquiring ${swapTarget} Testnet USDC via Testnet SDEX (XLM -> USDC)...`);
    const swapTx = new TransactionBuilder(acc, {
      fee: "200000",
      networkPassphrase: STELLAR_TESTNET_DEFAULTS.networkPassphrase,
    })
      .addOperation(
        Operation.pathPaymentStrictReceive({
          sendAsset: Asset.native(),
          sendMax: "100",
          destination: payer.publicKey(),
          destAsset: usdcAsset,
          destAmount: swapTarget,
          path: [],
        })
      )
      .setTimeout(60)
      .build();
    swapTx.sign(payer);
    await horizon.submitTransaction(swapTx);
  }

  console.log("Submitting Soroban SAC transfer to W... muxed contract address...");
  const rpcAcc = await rpcServer.getAccount(payer.publicKey());
  const usdcSac = new Contract(STELLAR_TESTNET_DEFAULTS.usdcSacId);
  const transferTx = new TransactionBuilder(rpcAcc, {
    fee: "100000",
    networkPassphrase: STELLAR_TESTNET_DEFAULTS.networkPassphrase,
  })
    .addOperation(
      usdcSac.call(
        "transfer",
        new Address(payer.publicKey()).toScVal(),
        new Address(wAddress).toScVal(),
        nativeToScVal(amountStroops, { type: "i128" })
      )
    )
    .setTimeout(60)
    .build();

  const prepared = await rpcServer.prepareTransaction(transferTx);
  prepared.sign(payer);
  const sent = await rpcServer.sendTransaction(prepared);
  if (sent.status === "ERROR") {
    throw new Error(`sendTransaction error: ${JSON.stringify(sent)}`);
  }

  for (let i = 0; i < 30; i++) {
    const polled = await rpcServer.getTransaction(sent.hash);
    if (polled.status === SorobanRpc.Api.GetTransactionStatus.SUCCESS) {
      console.log(`SUCCESS!`);
      console.log(`Transaction Hash: ${sent.hash}`);
      console.log(`Ledger:           ${polled.ledger}`);
      console.log(`Explorer:         https://stellar.expert/explorer/testnet/tx/${sent.hash}`);
      return;
    }
    if (polled.status === SorobanRpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Transaction failed: ${sent.hash}`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`Timed out confirming ${sent.hash}`);
}

main().catch((err) => {
  console.error("pay-testnet failed:", err);
  process.exit(1);
});
