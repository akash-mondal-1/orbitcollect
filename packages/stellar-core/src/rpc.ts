import {
  Account,
  Address,
  Contract,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc as SorobanRpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import { parseSacTransferEvent, type ParsedSacTransferEvent } from "./events.js";
import {
  isValidContractAddress,
  isValidMuxedContractAddress,
  isValidStellarAccountAddress,
} from "./muxed.js";

const SIMULATION_DUMMY_ACCOUNT =
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

export interface FetchVaultEventsParams {
  rpcUrl: string;
  vaultContractId: string;
  tokenContractId: string;
  startLedger?: number;
  cursor?: string | null;
  lookbackLedgers?: number;
  maxPages?: number;
}

export interface FetchVaultEventsResult {
  events: ParsedSacTransferEvent[];
  latestLedger: number;
  oldestLedger: number;
  nextCursor: string | null;
}

export async function withRpcRetry<T>(
  fn: () => Promise<T>,
  retries = 3,
  delayMs = 800
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < retries - 1) {
        await new Promise((r) => setTimeout(r, delayMs * (attempt + 1)));
      }
    }
  }
  throw lastErr;
}

/**
 * Queries Soroban RPC `getEvents` for SAC `transfer` events targeting `vaultContractId`.
 * Handles ledger retention clamping, cursor pagination, and expired-cursor recovery.
 */
export async function fetchVaultTransferEvents(
  params: FetchVaultEventsParams
): Promise<FetchVaultEventsResult> {
  if (!isValidContractAddress(params.vaultContractId)) {
    throw new Error(`Invalid vault contract ID: ${params.vaultContractId}`);
  }
  if (!isValidContractAddress(params.tokenContractId)) {
    throw new Error(`Invalid token contract ID: ${params.tokenContractId}`);
  }

  const server = new SorobanRpc.Server(params.rpcUrl);
  const health = await withRpcRetry(() => server.getHealth());
  const oldestLedger = health.oldestLedger;
  const latestLedger = health.latestLedger;
  const lookback = params.lookbackLedgers ?? 2000;
  const maxPages = params.maxPages ?? 10;

  const filters: SorobanRpc.Api.EventFilter[] = [
    {
      type: "contract",
      contractIds: [params.tokenContractId],
      topics: [
        [
          nativeToScVal("transfer", { type: "symbol" }).toXDR("base64"),
          "*",
          new Address(params.vaultContractId).toScVal().toXDR("base64"),
          "*",
        ],
      ],
    },
  ];

  const collected: ParsedSacTransferEvent[] = [];
  let currentCursor: string | undefined = params.cursor || undefined;
  let nextCursor: string | null = currentCursor ?? null;

  const defaultStart = Math.max(
    oldestLedger,
    params.startLedger ?? Math.max(oldestLedger, latestLedger - lookback)
  );

  for (let page = 0; page < maxPages; page++) {
    let response: SorobanRpc.Api.GetEventsResponse;
    try {
      if (currentCursor) {
        response = await withRpcRetry(() =>
          server.getEvents({
            filters,
            cursor: currentCursor!,
            limit: 100,
          })
        );
      } else {
        response = await withRpcRetry(() =>
          server.getEvents({
            filters,
            startLedger: defaultStart,
            limit: 100,
          })
        );
      }
    } catch (err) {
      // If a persisted cursor expired beyond RPC retention window, fall back cleanly to clamped startLedger
      if (currentCursor && page === 0) {
        currentCursor = undefined;
        response = await withRpcRetry(() =>
          server.getEvents({
            filters,
            startLedger: defaultStart,
            limit: 100,
          })
        );
      } else {
        throw err;
      }
    }

    for (const rawEv of response.events) {
      const parsed = parseSacTransferEvent(rawEv);
      if (
        parsed &&
        parsed.to === params.vaultContractId &&
        parsed.tokenContractId === params.tokenContractId
      ) {
        collected.push(parsed);
      }
    }

    nextCursor = response.cursor || nextCursor;
    if (response.events.length < 100 || !response.cursor || response.cursor === currentCursor) {
      break;
    }
    currentCursor = response.cursor;
  }

  return {
    events: collected,
    latestLedger,
    oldestLedger,
    nextCursor,
  };
}

export interface VerifiedTransactionResult {
  txHash: string;
  ledger: number;
  createdAt: number;
  events: ParsedSacTransferEvent[];
}

export async function verifyTransactionAndExtractSacTransfers(params: {
  rpcUrl: string;
  txHash: string;
  expectedVaultContractId: string;
  expectedTokenContractId: string;
}): Promise<VerifiedTransactionResult> {
  const server = new SorobanRpc.Server(params.rpcUrl);
  const tx = await withRpcRetry(() => server.getTransaction(params.txHash));

  if (tx.status !== SorobanRpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`Transaction ${params.txHash} status is ${tx.status}, expected SUCCESS`);
  }

  // Also fetch events at that exact ledger to reuse canonical EventResponse parsing
  const evRes = await fetchVaultTransferEvents({
    rpcUrl: params.rpcUrl,
    vaultContractId: params.expectedVaultContractId,
    tokenContractId: params.expectedTokenContractId,
    startLedger: tx.ledger,
    maxPages: 2,
  });

  const matching = evRes.events.filter((e) => e.txHash === params.txHash);
  return {
    txHash: params.txHash,
    ledger: tx.ledger,
    createdAt: tx.createdAt,
    events: matching,
  };
}

export interface VaultOnChainState {
  vaultContractId: string;
  tokenContractId: string;
  owner: string;
  balanceStroops: bigint;
  latestLedger: number;
}

export async function readVaultOnChainState(params: {
  rpcUrl: string;
  networkPassphrase: string;
  vaultContractId: string;
  tokenContractId: string;
}): Promise<VaultOnChainState> {
  const server = new SorobanRpc.Server(params.rpcUrl);
  const vault = new Contract(params.vaultContractId);
  const dummyAccount = new Account(SIMULATION_DUMMY_ACCOUNT, "0");

  const ownerTx = new TransactionBuilder(dummyAccount, {
    fee: "100",
    networkPassphrase: params.networkPassphrase,
  })
    .addOperation(vault.call("owner"))
    .setTimeout(30)
    .build();

  const balTx = new TransactionBuilder(
    new Account(SIMULATION_DUMMY_ACCOUNT, "0"),
    {
      fee: "100",
      networkPassphrase: params.networkPassphrase,
    }
  )
    .addOperation(vault.call("balance", new Address(params.tokenContractId).toScVal()))
    .setTimeout(30)
    .build();

  const [ownerSim, balSim] = await Promise.all([
    withRpcRetry(() => server.simulateTransaction(ownerTx)),
    withRpcRetry(() => server.simulateTransaction(balTx)),
  ]);

  if (SorobanRpc.Api.isSimulationError(ownerSim) || !ownerSim.result) {
    throw new Error(`Failed to simulate vault.owner(): ${JSON.stringify(ownerSim)}`);
  }
  if (SorobanRpc.Api.isSimulationError(balSim) || !balSim.result) {
    throw new Error(`Failed to simulate vault.balance(): ${JSON.stringify(balSim)}`);
  }

  const owner = String(scValToNative(ownerSim.result.retval));
  const balanceStroops = BigInt(scValToNative(balSim.result.retval));

  return {
    vaultContractId: params.vaultContractId,
    tokenContractId: params.tokenContractId,
    owner,
    balanceStroops,
    latestLedger: balSim.latestLedger,
  };
}

export async function buildWithdrawTransactionXdr(params: {
  rpcUrl: string;
  networkPassphrase: string;
  vaultContractId: string;
  tokenContractId: string;
  ownerAddress: string;
  recipientAddress: string;
  amountStroops: bigint;
}): Promise<string> {
  if (!isValidStellarAccountAddress(params.ownerAddress)) {
    throw new Error(`Invalid owner Stellar address: ${params.ownerAddress}`);
  }
  if (
    !isValidStellarAccountAddress(params.recipientAddress) &&
    !isValidContractAddress(params.recipientAddress)
  ) {
    throw new Error(`Invalid recipient Stellar address: ${params.recipientAddress}`);
  }
  if (params.amountStroops <= 0n) {
    throw new Error("Withdrawal amount must be positive");
  }

  const server = new SorobanRpc.Server(params.rpcUrl);
  const sourceAccount = await withRpcRetry(() =>
    server.getAccount(params.ownerAddress)
  );
  const vault = new Contract(params.vaultContractId);

  const tx = new TransactionBuilder(sourceAccount, {
    fee: "100000",
    networkPassphrase: params.networkPassphrase,
  })
    .addOperation(
      vault.call(
        "withdraw",
        new Address(params.tokenContractId).toScVal(),
        new Address(params.recipientAddress).toScVal(),
        nativeToScVal(params.amountStroops, { type: "i128" })
      )
    )
    .setTimeout(120)
    .build();

  const prepared = await withRpcRetry(() => server.prepareTransaction(tx));
  return prepared.toXDR();
}

export async function buildSacTransferTransactionXdr(params: {
  rpcUrl: string;
  networkPassphrase: string;
  tokenContractId: string;
  fromAddress: string;
  toMuxedAddress: string;
  amountStroops: bigint;
}): Promise<string> {
  if (!isValidStellarAccountAddress(params.fromAddress)) {
    throw new Error(`Invalid payer Stellar address: ${params.fromAddress}`);
  }
  if (!isValidMuxedContractAddress(params.toMuxedAddress)) {
    throw new Error(`Invalid W... muxed destination address: ${params.toMuxedAddress}`);
  }
  if (params.amountStroops <= 0n) {
    throw new Error("Transfer amount must be positive");
  }

  const server = new SorobanRpc.Server(params.rpcUrl);
  const sourceAccount = await withRpcRetry(() =>
    server.getAccount(params.fromAddress)
  );
  const token = new Contract(params.tokenContractId);

  const tx = new TransactionBuilder(sourceAccount, {
    fee: "100000",
    networkPassphrase: params.networkPassphrase,
  })
    .addOperation(
      token.call(
        "transfer",
        new Address(params.fromAddress).toScVal(),
        new Address(params.toMuxedAddress).toScVal(),
        nativeToScVal(params.amountStroops, { type: "i128" })
      )
    )
    .setTimeout(120)
    .build();

  const prepared = await withRpcRetry(() => server.prepareTransaction(tx));
  return prepared.toXDR();
}

/**
 * Inspects a parsed Soroban RPC TransactionEnvelope XDR object to confirm it contains
 * a direct `invokeContract` operation calling `withdraw` on `expectedVaultContractId`.
 */
export function hasVaultWithdrawInvocation(
  envelopeXdrObj: unknown,
  expectedVaultContractId: string
): boolean {
  if (!envelopeXdrObj || typeof envelopeXdrObj !== "object") return false;
  const env = envelopeXdrObj as {
    v1?: { tx?: { operations?: Array<Record<string, unknown>> } };
    feeBump?: {
      tx?: {
        innerTx?: {
          v1?: { tx?: { operations?: Array<Record<string, unknown>> } };
        };
      };
    };
  };

  const ops =
    env.v1?.tx?.operations ?? env.feeBump?.tx?.innerTx?.v1?.tx?.operations ?? [];

  for (const op of ops) {
    const body = op.body as
      | {
          invokeHostFunctionOp?: {
            hostFunction?: {
              invokeContract?: {
                contractAddress?: { contractId?: ArrayLike<number> | Record<string, number> };
                functionName?: string | { toString(): string };
              };
            };
          };
        }
      | undefined;

    const ic = body?.invokeHostFunctionOp?.hostFunction?.invokeContract;
    if (!ic || String(ic.functionName) !== "withdraw") continue;

    const rawCid = ic.contractAddress?.contractId;
    if (!rawCid) continue;
    const bytes =
      rawCid instanceof Uint8Array
        ? rawCid
        : Uint8Array.from(Object.values(rawCid));
    if (bytes.length !== 32) continue;

    if (StrKey.encodeContract(bytes) === expectedVaultContractId) {
      return true;
    }
  }
  return false;
}

export async function verifySubmittedWithdrawTransaction(params: {
  rpcUrl: string;
  txHash: string;
  expectedVaultContractId: string;
  expectedTokenContractId: string;
}): Promise<{
  txHash: string;
  ledger: number;
  toAddress: string;
  amountStroops: bigint;
}> {
  const server = new SorobanRpc.Server(params.rpcUrl);
  const tx = await withRpcRetry(() => server.getTransaction(params.txHash));
  if (tx.status !== SorobanRpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`Withdraw transaction ${params.txHash} status is ${tx.status}`);
  }

  const envelopeObj =
    typeof (tx.envelopeXdr as { toXdrObject?: () => unknown })?.toXdrObject === "function"
      ? (tx.envelopeXdr as { toXdrObject: () => unknown }).toXdrObject()
      : tx.envelopeXdr;

  if (!hasVaultWithdrawInvocation(envelopeObj, params.expectedVaultContractId)) {
    throw new Error(
      `Transaction ${params.txHash} did not invoke withdraw() on vault ${params.expectedVaultContractId}`
    );
  }

  // Inspect SAC transfer event emitted from vault -> recipient inside this tx
  const evRes = await fetchVaultTransferEventsForOutflow({
    rpcUrl: params.rpcUrl,
    vaultContractId: params.expectedVaultContractId,
    tokenContractId: params.expectedTokenContractId,
    startLedger: tx.ledger,
  });

  const matching = evRes.find((e) => e.txHash === params.txHash);
  if (!matching) {
    throw new Error(
      `No verified token transfer out of vault ${params.expectedVaultContractId} found in tx ${params.txHash}`
    );
  }

  return {
    txHash: params.txHash,
    ledger: tx.ledger,
    toAddress: matching.to,
    amountStroops: matching.amountStroops,
  };
}

async function fetchVaultTransferEventsForOutflow(params: {
  rpcUrl: string;
  vaultContractId: string;
  tokenContractId: string;
  startLedger: number;
}): Promise<ParsedSacTransferEvent[]> {
  const server = new SorobanRpc.Server(params.rpcUrl);
  const response = await withRpcRetry(() =>
    server.getEvents({
      startLedger: params.startLedger,
      filters: [
        {
          type: "contract",
          contractIds: [params.tokenContractId],
          topics: [
            [
              nativeToScVal("transfer", { type: "symbol" }).toXDR("base64"),
              new Address(params.vaultContractId).toScVal().toXDR("base64"),
              "*",
              "*",
            ],
          ],
        },
      ],
      limit: 50,
    })
  );

  return response.events
    .map(parseSacTransferEvent)
    .filter((e): e is ParsedSacTransferEvent => e !== null);
}
