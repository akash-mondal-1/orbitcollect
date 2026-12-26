# ORBITCOLLECT

**One Smart Account. Thousands of Payment Addresses. Zero Manual Reconciliation.**

Built for **Stellar Hacks: Full Orbit 2026** on **Stellar Protocol 30 (Bell)** (`CAP-84` Muxed Contract Addresses).

- **Live Deployment:** https://orbitcollect.vercel.app/ *(see [Feature Status](#4-feature-status) for current DB configuration note)*
- **Public Repository:** https://github.com/akash-mondal-1/orbitcollect
- **On-Chain Evidence:** [`docs/ONCHAIN_EVIDENCE.md`](docs/ONCHAIN_EVIDENCE.md)
- **Security Policy:** [`SECURITY.md`](SECURITY.md)
- **DoraHacks Submission Kit:** [`docs/SUBMISSION_PACKAGE.md`](docs/SUBMISSION_PACKAGE.md)

---

## 1. Problem Statement

Merchants, marketplaces, payment platforms, and NGOs accepting USDC on smart contract accounts face a reconciliation bottleneck:
- Deploying a separate smart contract per invoice or customer adds contract deployment cost, key management complexity, and fragmented liquidity.
- Using a single shared contract address with free-text memos breaks when payers forget memos, use wallets/contracts without classic memo support, or send funds via Stellar Asset Contract (SAC) `transfer` invocations.

## 2. Solution & Target Users

**ORBITCOLLECT** solves this with a single deployed `OrbitCollectVault` Soroban smart contract combined with **Protocol 30 (`W...`) muxed contract addresses**:
1. Merchant creates an invoice -> ORBITCOLLECT assigns a unique `uint64` muxed ID and encodes a Protocol 30 `W...` deposit address bound to the single vault contract.
2. Customer sends Testnet USDC via SAC `transfer` directly to that `W...` address.
3. Stellar settles the funds into the single base `C...` vault contract and emits a SAC `transfer` event containing `to_muxed_id`.
4. ORBITCOLLECT's idempotent indexer extracts `to_muxed_id`, verifies the transaction, token contract, vault contract, and amount, and reconciles the matching invoice (`PARTIAL`, `PAID`, or `OVERPAID`).
5. Only the on-chain vault owner can withdraw settled USDC from `OrbitCollectVault`.

**Target Users (MVP Scope: Single Merchant Account)**
- Online marketplaces collecting per-order payments into a single treasury vault
- Small & medium businesses invoicing in USDC
- Donation platforms and NGOs attributing donor campaigns without deploying per-campaign contracts

### Market Fit & Ecosystem Comparison

| Approach | Custody & Contract Model | Attribution Mechanism | What ORBITCOLLECT Adds |
|---|---|---|---|
| **Classic Stellar Muxed (`M...`)** | Classic `G...` account (no Soroban programmable vault) | 64-bit muxed ID on classic payments | Extends multiplexing to a **Soroban smart-account vault (`C...`)** using Protocol 30 `W...` addresses + complete invoice ledger & reconciliation workflow |
| **Per-Invoice Smart Contracts** | One contract deployed per invoice/customer | Separate contract addresses | Eliminates per-invoice contract deployment overhead and keeps all settled USDC pooled in one treasury vault |
| **Request Finance** | Multi-chain invoicing platform (primarily EVM ecosystems) | Payment reference tracking per invoice | Open-source, Stellar-native Protocol 30 smart-account multiplexing (`W...`) with Soroban vault custody |
| **Coinbase Commerce / Business** | Custodial payment gateway | Gateway-managed deposit addresses | Self-custodial Soroban vault (`owner.require_auth()`) with no built-in platform fee; standard Stellar network fees apply |

*(Note: ORBITCOLLECT does not claim to have invented muxed addresses; Protocol 30 / CAP-84 provides the underlying `W...` capability, while ORBITCOLLECT turns it into a verifiable merchant invoicing and reconciliation workflow.)*

---

## 3. Product Architecture

```
+-----------------------+        1. Create Invoice        +---------------------------+
| Merchant Dashboard    | ------------------------------> | Next.js API + Postgres /  |
| (Next.js + WalletsKit)| <------------------------------ | SQLite Invoice Ledger     |
+-----------------------+   2. Returns unique W... addr   +---------------------------+
            |                                                           ^
            | 5. Owner-signed withdraw()                                | 4. Idempotent
            v                                                           |    reconciliation
+-----------------------+   3. Customer SAC transfer(W...)  +---------------------------+
| OrbitCollectVault     | <------------------------------ | Stellar Testnet RPC       |
| (Soroban Rust v30)    |   SAC emits transfer event      | (getEvents / getTx)       |
| C... base custody     |   with `to_muxed_id: u64`       +---------------------------+
+-----------------------+                                               ^
                                                                        |
                                                          +---------------------------+
                                                          | @orbitcollect/indexer     |
                                                          | (Background / API sync)   |
                                                          +---------------------------+
```

### Explicit On-Chain vs. Off-Chain Boundaries
- **On-Chain Payment Settlement:** Customers invoke the official USDC Stellar Asset Contract (`transfer(from, to: MuxedAddress, amount)`). Stellar Core validates and settles the balance change on-chain.
- **On-Chain Token Custody:** All received USDC resides in the single `OrbitCollectVault` (`C...`) contract balance inside the USDC SAC.
- **No Contract Callback Claim:** In Stellar Protocol 30, transferring tokens to a `W...` muxed contract address does **not** invoke a callback inside `OrbitCollectVault`.
- **Off-Chain Event Indexing & Reconciliation:** ORBITCOLLECT's indexer queries Soroban RPC `getEvents` for SAC `transfer` events targeting `VAULT_CONTRACT_ID`, parses `to_muxed_id`, and updates off-chain invoice statuses inside database transactions keyed by unique `event_id`.

---

## 4. Feature Status

| Feature | Status | Notes |
|---|---|---|
| Protocol 30 `W...` muxed address encode/decode/validation | Completed & Tested | Implemented in `@orbitcollect/stellar-core` (`StrKey.encodeMuxedContract`) |
| Soroban `OrbitCollectVault` smart contract (`soroban-sdk 30.0.0`) | Completed, Tested & Deployed | Deployed on Stellar Testnet (`CBZAE6...OYRPAK`); 5/5 unit tests pass |
| Wallet connection (`@creit.tech/stellar-wallets-kit` v2.8.0) | Implemented | Supports Freighter, xBull, Albedo, etc. (client-side only) |
| Merchant authentication (SEP-10 style challenge + API key) | Completed & Tested | Domain-bound, single-use nonce Ed25519 tx-hash challenge (`sequence=0`) against on-chain `vault.owner()` |
| Invoice creation & unique `uint64` muxed ID allocation | Completed & Tested | DB `UNIQUE` constraints prevent muxed ID or `W...` collisions |
| Payment indexer (RPC `getEvents`, pagination, cursor, idempotency) | Completed & Tested | DB lease-locked sync via `POST /api/indexer/sync`, `/pay/[id]` auto-poll, `GET /api/cron/sync`, and standalone `apps/indexer` |
| Automatic reconciliation (`PENDING`, `PARTIAL`, `PAID`, `OVERPAID`) | Completed & Tested | Exact integer stroop math; audit trail per event |
| Owner-authorized withdrawals + on-chain tx verification | Completed & Tested | Contract enforces `owner.require_auth()`; API verifies `withdraw()` envelope invocation + SAC outflow event via RPC |
| Shareable `/pay/[id]` checkout & QR code page | Completed | Displays QR code, copyable `W...` address, 10s Testnet auto-check, wallet pay button, and CLI command |
| Public cloud deployment (Vercel + Supabase) | Partially Verified (Action Required) | Frontend deployed at `https://orbitcollect.vercel.app/` (`GET /` 200, `/api/auth/session` 200, auth guards 401), but DB-backed API routes currently return `500` because `DATABASE_URL` is not yet configured in Vercel Production env vars. |
| Interactive browser wallet signing (Freighter/xBull) | Implemented / Requires Interactive Browser Test | Verified with script-based Ed25519 Testnet signing; interactive browser wallet popup approval requires a user browser with Freighter on Testnet. |

---

## 5. Technology Stack

- **Smart Contract:** Rust, `soroban-sdk = "30.0.0"`, `stellar-cli 30.0.1` (`wasm32v1-none`)
- **Blockchain Core:** `@stellar/stellar-sdk` `17.5.0`, Stellar Testnet (Protocol 30)
- **Wallet Integration:** `@creit.tech/stellar-wallets-kit` `2.8.0`
- **Backend & Indexer:** Node.js `24+`, TypeScript, Next.js API Routes + standalone `apps/indexer` worker
- **Database:** PostgreSQL / Supabase (`pg` + `supabase/migrations/001_init.sql`) with automatic local `node:sqlite` fallback when `DATABASE_URL` is unset
- **Frontend:** Next.js `16.5.1` (App Router), React `19.3.1`, Tailwind CSS `4.3.5`, `lucide-react`, `qrcode.react`

---

## 6. Prerequisites

- **Node.js** `>= 22.13` (tested on `v24.14.1`, which includes built-in `node:sqlite`)
- **npm** `>= 10` (tested on `11.11.0`)
- **Rust** + `wasm32v1-none` target (`rustup target add wasm32v1-none`, tested on `rustc 1.96.0`) — only required if rebuilding/testing the Soroban contract
- **Stellar CLI** `>= 30.0.0` (tested on `stellar 30.0.1`) — required to build/deploy `soroban-sdk 30.0.0` contracts

---

## 7. Environment Variables

Copy `.env.example` to `.env` at the repository root:

```bash
cp .env.example .env
```

| Variable | Required | Description |
|---|---|---|
| `STELLAR_NETWORK` | Yes | `TESTNET` |
| `STELLAR_RPC_URL` | Yes | Soroban RPC endpoint (`https://soroban-testnet.stellar.org`) |
| `STELLAR_HORIZON_URL` | Yes | Horizon endpoint (`https://horizon-testnet.stellar.org`) |
| `VAULT_CONTRACT_ID` | Yes | Deployed `OrbitCollectVault` contract (`C...`) |
| `USDC_ASSET_CODE` | Yes | `USDC` |
| `USDC_ASSET_ISSUER` | Yes | Official Testnet USDC issuer (`GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`) |
| `USDC_SAC_CONTRACT_ID` | Yes | Testnet USDC SAC (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`) |
| `NEXT_PUBLIC_STELLAR_NETWORK` | Yes | Public network label for client (`TESTNET`) |
| `NEXT_PUBLIC_STELLAR_RPC_URL` | Yes | Public Soroban RPC URL for client tx submission |
| `NEXT_PUBLIC_VAULT_CONTRACT_ID` | Yes | Public vault contract ID |
| `NEXT_PUBLIC_USDC_SAC_CONTRACT_ID` | Yes | Public USDC SAC contract ID |
| `DATABASE_URL` | Optional | Supabase / PostgreSQL connection URI. If omitted, uses local SQLite at `SQLITE_DB_PATH` |
| `SQLITE_DB_PATH` | Optional | Path for local SQLite file (default `./data/orbitcollect.db`) |
| `AUTH_SESSION_SECRET` | Recommended | 32-byte random hex secret for HMAC session cookies |
| `MERCHANT_API_KEY` | Optional | Server-side API key for headless scripts (`npm run demo:e2e`) or API-key login |
| `INDEXER_POLL_INTERVAL_MS` | Optional | Polling interval in ms for `apps/indexer` (default `6000`) |
| `INDEXER_LOOKBACK_LEDGERS` | Optional | Initial ledger lookback window on cold start (default `2000`) |

Never commit `.env`, secret seeds, or `*.secret.json` files.

---

## 8. Installation & Setup

```bash
# 1. Clone and install workspace dependencies
git clone https://github.com/akash-mondal-1/orbitcollect.git
cd orbitcollect
npm install

# 2. Configure environment
cp .env.example .env
# Generate AUTH_SESSION_SECRET and MERCHANT_API_KEY:
node -e "console.log('AUTH_SESSION_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log('MERCHANT_API_KEY=oc_test_' + require('crypto').randomBytes(16).toString('hex'))"
```

### Database Setup

- **Zero-Config Local Mode (Default):** Leave `DATABASE_URL` unset in `.env`. Both `apps/web` and `apps/indexer` automatically initialize `./data/orbitcollect.db` using Node's built-in `node:sqlite`.
- **Supabase / PostgreSQL Mode:**
  1. Run [`supabase/migrations/001_init.sql`](supabase/migrations/001_init.sql) in your Supabase SQL Editor (or via `psql "$DATABASE_URL" -f supabase/migrations/001_init.sql`).
  2. Set `DATABASE_URL=postgresql://...` in `.env`.

---

## 9. Smart Contract Build, Test & Deploy

```bash
# Run Soroban Rust unit tests (5 tests covering muxed deposits, auth, error bounds, ownership transfer)
npm run test:contract

# Build optimized WASM (requires stellar-cli >= 30.0.0)
cd contracts/vault
stellar contract build
cd ../..

# Deploy a fresh vault to Stellar Testnet (replace <MERCHANT_SECRET_OR_ALIAS> and <MERCHANT_PUBLIC_G>)
stellar contract deploy \
  --wasm contracts/vault/target/wasm32v1-none/release/orbitcollect_vault.wasm \
  --source-account <MERCHANT_SECRET_OR_ALIAS> \
  --network testnet \
  -- \
  --owner <MERCHANT_PUBLIC_G>
```

---

## 10. Running the Application

```bash
# Build all TypeScript packages and Next.js production bundle
npm run build

# Start the web dashboard & API (http://localhost:3000)
npm run start

# (Optional, in a second terminal) Run the continuous background payment indexer
npm run dev:indexer
```

For local development with hot reload:
```bash
npm run dev
```

### Serverless Deployment (Vercel + Supabase)
Vercel serverless functions do not run a permanent background worker. In serverless deployments, ORBITCOLLECT uses a **bounded, DB-lease-locked sync model**:
1. **Checkout Auto-Poll:** `/pay/[id]` polls `POST /api/indexer/sync` every 10s while waiting on a `PENDING` or `PARTIAL` invoice.
2. **Manual Trigger:** The dashboard **Sync Testnet Events** button invokes `POST /api/indexer/sync` (with a 3s public cooldown).
3. **Scheduled Trigger:** `GET /api/cron/sync` (protected by `Authorization: Bearer $CRON_SECRET`) can be triggered by Vercel Cron (Pro plan) or an external scheduler (e.g., GitHub Actions / cron-job.org).
4. **Optional Continuous Worker:** Self-host `apps/indexer` on any Node.js worker host alongside `DATABASE_URL` for sub-10s continuous polling.

Configure Vercel with:
- **Root Directory:** `.` (monorepo root) or `apps/web` with workspace build `npm run build`
- **Build Command:** `npm run build --workspace=packages/stellar-core && npm run build --workspace=apps/web`
- **Server Env Vars:** `DATABASE_URL` (use Supabase Session/Transaction Pooler URI), `AUTH_SESSION_SECRET`, `MERCHANT_API_KEY`, `CRON_SECRET`, plus Stellar Testnet vars from `.env.example`.

---

## 11. Running Tests & End-to-End Verification

### Unit & Integration Tests
```bash
# 1. Soroban smart contract unit tests (5 tests)
npm run test:contract

# 2. Stellar Core (7 tests), DB/Reconciliation (2 tests), & Web TypeScript check
npm run test

# 3. Optional: Run the DB suite directly against live PostgreSQL / Supabase
TEST_DATABASE_URL="postgresql://..." npm run test --workspace=packages/db
```

### Full Live Stellar Testnet End-to-End Demo
With the server running (`npm run start` or `npm run dev`) and `MERCHANT_API_KEY` set in `.env`:

```bash
npm run demo:e2e
```

This script:
1. Checks `/api/health` against Stellar Testnet RPC.
2. Creates two invoices via authenticated `POST /api/invoices`, generating two unique `W...` addresses.
3. Funds an ephemeral Testnet payer via Friendbot, adds a USDC trustline, and acquires genuine Testnet USDC via Testnet SDEX `pathPaymentStrictReceive`.
4. Submits real Testnet SAC `transfer` transactions (`1.10 USDC` exact to Invoice 1; `0.75 USDC` partial + `1.25 USDC` completion to Invoice 2).
5. Calls `POST /api/indexer/sync` and verifies `PARTIAL` -> `PAID` state transitions and idempotency (`processedCount === 0` on re-sync).

### Paying Any Invoice from CLI
```bash
npm run pay:testnet -- <W_MUXED_ADDRESS> <AMOUNT_USDC>
```

---

## 12. Verified Stellar Testnet Evidence

All identifiers below were genuinely generated, executed, and verified on **Stellar Testnet (Protocol 30)**:

- **Network Passphrase:** `Test SDF Network ; September 2015`
- **USDC Asset:** `USDC` issued by `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`
- **USDC SAC Contract ID:** `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`
- **Deployed `OrbitCollectVault` Contract ID:** `CBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYRPAK`
  - Explorer: https://lab.stellar.org/r/testnet/contract/CBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYRPAK
  - WASM Upload Tx: `f5b3f45341b3fdaf4964c896aa92c5f75a499d9c3bc69e9214eefd92bae9e5c2`
  - Contract Deploy Tx: `4e2b9ef53e4cdc6edcd3f74d348c556fec84f74c9f6e97f0d7ad726f78d26195`
  - Vault Owner (`__constructor`): `GBZHERUI7KMISXENDTFLUZDUOF5F3YSUAGM2KGC3TJ2E7BLSGMY2PL5W`

### Genuine Testnet Transactions
| Action | Details | Ledger | Transaction Hash |
|---|---|---|---|
| Spike Payment #1 (`muxedId=100001`) | `1.25 USDC` -> `WBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYQAAAAAAAAAMGUEEYO` | `6265282` | [`e5cd4b2ae7abb631326c6c58a38b72d87c5457b735f858776e3a140918cee886`](https://stellar.expert/explorer/testnet/tx/e5cd4b2ae7abb631326c6c58a38b72d87c5457b735f858776e3a140918cee886) |
| Spike Payment #2 (`muxedId=100002`) | `2.50 USDC` -> `WBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYQAAAAAAAAAMGUJVLO` | `6265284` | [`5121706a203cbb6f2c50aa7280a4d4024dfe9238c84cbfe73e8ef24b5f24c642`](https://stellar.expert/explorer/testnet/tx/5121706a203cbb6f2c50aa7280a4d4024dfe9238c84cbfe73e8ef24b5f24c642) |
| Owner Withdrawal (`withdraw`) | `1.00 USDC` -> `GBZHERUI7KMISXENDTFLUZDUOF5F3YSUAGM2KGC3TJ2E7BLSGMY2PL5W` | `6265304` | [`73e7631d342d47a065452164dab74ca6ae91299b404ebb264617be1d57c26bb9`](https://stellar.expert/explorer/testnet/tx/73e7631d342d47a065452164dab74ca6ae91299b404ebb264617be1d57c26bb9) |
| E2E Invoice 1 (`muxedId=193185518391`) | `1.10 USDC` exact (`PAID`) | `6265723` | [`e4d432e24fca9903ebd59cdfdfe9c0de264bc8fb08194b2470749daa26002e0a`](https://stellar.expert/explorer/testnet/tx/e4d432e24fca9903ebd59cdfdfe9c0de264bc8fb08194b2470749daa26002e0a) |
| E2E Invoice 2 Installment 1 (`muxedId=220113144894`) | `0.75 USDC` of `2.00 USDC` (`PARTIAL`) | `6265732` | [`7b1fec4d0ec3508a70cbfb25db9d98ca949dbcf4fa09570845a4e251210ed161`](https://stellar.expert/explorer/testnet/tx/7b1fec4d0ec3508a70cbfb25db9d98ca949dbcf4fa09570845a4e251210ed161) |
| E2E Invoice 2 Installment 2 (`muxedId=220113144894`) | `1.25 USDC` completion (`PAID`) | `6265738` | [`a2f8df2233cee94efc3cd1aeddbe5ec2bc0177d93dfa2c7b06c4feca7a16ff41`](https://stellar.expert/explorer/testnet/tx/a2f8df2233cee94efc3cd1aeddbe5ec2bc0177d93dfa2c7b06c4feca7a16ff41) |

---

## 13. Security Considerations, Evidence & Known Limitations

Detailed documentation:
- **Full On-Chain Evidence & Verification Commands:** [`docs/ONCHAIN_EVIDENCE.md`](docs/ONCHAIN_EVIDENCE.md)
- **Security Architecture & Threat Model:** [`SECURITY.md`](SECURITY.md)
- **License:** [`LICENSE`](LICENSE) (MIT)

### Security Controls
- **No Private Keys in DB or Frontend:** Client env vars contain only public contract/network identifiers. Signing happens exclusively in the user's Stellar wallet via `@creit.tech/stellar-wallets-kit` (or in local CLI test scripts with gitignored ephemeral Testnet files).
- **On-Chain Withdrawal Authorization:** `OrbitCollectVault.withdraw` enforces `owner.require_auth()` on-chain; arbitrary accounts fail with `Error(Auth, InvalidAction)`.
- **Authenticated Merchant APIs:** `POST /api/invoices`, `PATCH /api/invoices/[id]`, `POST /api/withdrawals/prepare`, and `POST /api/withdrawals` require either a verified Ed25519 challenge signature from the on-chain vault owner (`HttpOnly` HMAC cookie) or a constant-time verified `MERCHANT_API_KEY`.
- **No Client-Trusted Payment Status:** Invoices only update from verified SAC `transfer` events fetched from Stellar RPC; withdrawal records are only persisted after `verifySubmittedWithdrawTransaction` confirms on-chain execution.
- **Database Integrity:** Unique constraints on `invoices.reference_code`, `invoices.muxed_id`, `invoices.muxed_address`, `payments.event_id`, and `withdrawals.tx_hash` plus transactional ingestion prevent duplicate credits.

### Known Limitations
1. **Single-Merchant MVP:** Designed around one deployed `OrbitCollectVault` contract per instance. Multi-tenant merchant vault factories are out of scope for this MVP.
2. **Soroban RPC Retention Window:** Public Soroban RPC nodes retain events for ~7 days (`oldestLedger`..`latestLedger`). If the indexer is offline longer than the retention window, historical backfill requires a Stellar Hubble/archive RPC provider.
3. **Off-Chain Indexer Dependency:** Because SAC transfers to `W...` addresses do not invoke a contract hook, invoice reconciliation depends on the indexer (`apps/indexer` or `/api/indexer/sync`) running.
4. **Local vs. Public Deployment:** Tested end-to-end against live Stellar Testnet (`localhost:3000` + `data/orbitcollect.db`). Public Vercel/Supabase deployment requires supplying your own `DATABASE_URL`, `AUTH_SESSION_SECRET`, and hosting credentials.

---

## 14. License

MIT License. Built with official Stellar SDKs (`soroban-sdk`, `@stellar/stellar-sdk`, `@creit.tech/stellar-wallets-kit`).
