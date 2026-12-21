# Security Architecture & Threat Model

ORBITCOLLECT is a Stellar Testnet MVP built for **Stellar Hacks: Full Orbit 2026**. It has not undergone a third-party external smart contract audit and is intended for Testnet evaluation rather than unaudited Mainnet custody.

---

## 1. Key Custody & Environment Separation

- **Zero Private Keys in Database or Frontend:** No seed phrases (`S...`) or private keys are stored in SQLite/PostgreSQL or exposed via `NEXT_PUBLIC_*` environment variables.
- **Browser Signing Only:** Merchant authentication challenges, customer invoice payments, and merchant vault withdrawals are signed client-side via `@creit.tech/stellar-wallets-kit`.
- **Server-Only Secrets:** `DATABASE_URL`, `AUTH_SESSION_SECRET`, `MERCHANT_API_KEY`, and `CRON_SECRET` are read strictly in server-side Node/Next.js modules.

---

## 2. Smart Contract Controls (`OrbitCollectVault`)

Source: [`contracts/vault/src/lib.rs`](contracts/vault/src/lib.rs)

- **Atomic Initialization:** `__constructor(env, owner)` sets `DataKey::Owner` during contract deployment, eliminating post-deploy initialization front-running.
- **Authorization:** Both `withdraw` and `transfer_ownership` enforce `owner.require_auth()` via the Soroban host. Unauthorized callers panic with `HostError: Error(Auth, InvalidAction)`.
- **Input & Balance Guards:** `withdraw` rejects `amount <= 0` (`VaultError::InvalidAmount`) and `amount > current_balance` (`VaultError::InsufficientBalance`).
- **Custody Risk & TTL Notice:**
  - All settled USDC is controlled by the single `owner` key configured on `OrbitCollectVault`. Compromising the owner key compromises vault funds; production deployments should use a Stellar multisig or threshold smart-account policy as the `owner` address.
  - Soroban instance storage and WASM entries have finite ledger TTLs. Operators should extend contract TTLs periodically using `stellar contract extend --id <CONTRACT_ID> --network testnet` before archival.

---

## 3. Merchant Authentication & API Protection

Implemented in [`apps/web/src/lib/auth.ts`](apps/web/src/lib/auth.ts):

- **Wallet Challenge Authentication (SEP-10-inspired, not formal SEP-10):**
  - `POST /api/auth/challenge` verifies the requested `G...` address matches the current on-chain `vault.owner()` and returns an HMAC-signed `challengeToken` plus an unsigned Stellar transaction (`sequence = "0"`, `timeBounds = 5 minutes`) containing `orbitcollect_auth` (random 128-bit nonce) and `orbitcollect_domain` (request host).
  - `POST /api/auth/verify` validates the HMAC token, host domain binding, `sequence === "0"`, active `timeBounds`, `ManageData` operations, cryptographic Ed25519 signature over `tx.hash()`, current on-chain `vault.owner()`, and consumes the nonce atomically in `used_auth_nonces` (`ON CONFLICT DO NOTHING`) to prevent replay attacks.
  - Note: This is **not** formal SEP-10 (which requires a server signing account and `stellar.toml` `WEB_AUTH_ENDPOINT`); it is a non-executable `sequence = 0` transaction challenge.
- **Session Management & CSRF:**
  - Issued cookies use `HttpOnly`, `SameSite=Lax`, and `Secure` (in production), signed with HMAC-SHA256 (`AUTH_SESSION_SECRET`).
  - Mutating requests using cookie auth validate `Origin` against request `Host`, and re-verify `merchantAddress === currentVaultOwner` (15-second cache) so on-chain ownership transfers invalidate prior owner sessions.
- **API Key Mode:** Optional `MERCHANT_API_KEY` uses `crypto.timingSafeEqual` for automated E2E testing or extension-free verification.

---

## 4. Public Checkout & Withdrawal Verification

- **Public Checkout Minimization:** `GET /api/payments` and public `GET /api/invoices/[id]` omit raw event JSON dumps (`rawEventJson`) and withhold internal `auditLogs` unless merchant-authenticated.
- **No Client-Trusted Payment Status:** Frontend checkout never marks an invoice paid. Invoices transition only when the indexer parses a confirmed SAC `transfer` event from Soroban RPC matching `tokenContractId`, `to === vaultContractId`, and `to_muxed_id`.
- **Withdrawal Verification:** `POST /api/withdrawals` calls `verifySubmittedWithdrawTransaction`, which verifies:
  1. `getTransaction(txHash)` returned `SUCCESS`.
  2. The transaction envelope invoked `withdraw` on `VAULT_CONTRACT_ID` (`hasVaultWithdrawInvocation`).
  3. The SAC emitted a matching `transfer` event from `VAULT_CONTRACT_ID` for `USDC_SAC_CONTRACT_ID`.
  4. `withdrawals.tx_hash` `UNIQUE` constraint rejects duplicate withdrawal recording.

---

## 5. Indexer & Database Integrity

- **PostgreSQL / Supabase RLS:** [`supabase/migrations/001_init.sql`](supabase/migrations/001_init.sql) enables Row Level Security (`ENABLE ROW LEVEL SECURITY`) on all 6 tables with no permissive `anon`/`authenticated` policies, blocking Supabase PostgREST Data API exposure.
- **Idempotency & Concurrency:** `payments.event_id` (`UNIQUE`), `invoices.muxed_id` (`UNIQUE`), and `invoices.muxed_address` (`UNIQUE`) enforce uniqueness at the database level. `syncVaultEventsOnce` acquires a DB lease lock (`sync_locked_until`) so concurrent serverless `/api/indexer/sync` calls do not race.
- **Numeric Precision:** Stroop amounts use 64-bit `BIGINT` (returned as strings by `pg`) and `BigInt` arithmetic in TypeScript; `muxed_id` is stored as `TEXT` to support the full `uint64` range without JS `Number` precision loss.
