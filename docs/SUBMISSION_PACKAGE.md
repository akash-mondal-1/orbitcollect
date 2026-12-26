# ORBITCOLLECT — DoraHacks Submission Package

> **Important Pre-Submit Note (2026-12-26):** Do not paste any unverified production claims into DoraHacks. Before submitting, add `DATABASE_URL` (Supabase pooler URI) in Vercel, redeploy `https://orbitcollect.vercel.app/`, run `ORBITCOLLECT_BASE_URL=https://orbitcollect.vercel.app npm run demo:e2e`, and replace/append the fresh production Testnet transaction hashes below.

---

## Project Title
**ORBITCOLLECT**

## Tagline
One Smart Account. Thousands of Payment Addresses. Zero Manual Reconciliation.

## Short Description
ORBITCOLLECT lets merchants collect and automatically reconcile USDC payments across thousands of invoices using a single Soroban smart-account vault and Stellar Protocol 30 (`W...`) muxed contract addresses.

## Links
- **GitHub Repository:** https://github.com/akash-mondal-1/orbitcollect
- **Live Application:** https://orbitcollect.vercel.app/
- **Deployed Testnet Vault Contract:** https://lab.stellar.org/r/testnet/contract/CBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYRPAK

---

## Detailed Project Description

### Problem Statement
When merchants, marketplaces, payment platforms, or NGOs accept USDC on smart contract accounts, attributing incoming payments to specific invoices is difficult:
- Deploying a separate smart contract per invoice creates deployment overhead, operational complexity, and fragmented balances.
- Sharing a single contract address with free-text memos breaks when payers omit memos or interact through contract/SAC transfer flows that do not carry classic memos.

### Solution
ORBITCOLLECT pairs a single deployed Soroban smart contract (`OrbitCollectVault`, `soroban-sdk 30.0.0`) with **Stellar Protocol 30 (Bell) / CAP-84 muxed contract addresses (`W...`)**:
1. The merchant creates an invoice. ORBITCOLLECT assigns a collision-resistant `uint64` muxed ID and encodes a valid `W...` deposit address pointing to the single vault contract.
2. Customers send official Testnet USDC directly to that `W...` address via Stellar Asset Contract (SAC) `transfer`.
3. Stellar settles the funds into the single base `C...` vault contract and emits a SAC `transfer` event containing `to_muxed_id`.
4. ORBITCOLLECT's idempotent indexer extracts `to_muxed_id`, verifies token/destination/amount, and reconciles the matching invoice (`PENDING` → `PARTIAL` → `PAID` / `OVERPAID`).
5. Only the on-chain vault owner can withdraw settled USDC (`owner.require_auth()`).

### Innovation
ORBITCOLLECT does **not** claim to invent muxed contract addresses—Protocol 30 / CAP-84 provides the underlying primitive. Our contribution is the **complete, verifiable, self-custodial merchant workflow** built on top of it:
- Shared smart-account custody + unique per-invoice `W...` address allocation (`@orbitcollect/stellar-core`)
- Explicit handling of Protocol 30's event model (no misleading contract-callback claim)
- Deterministic integer-stroop partial/exact/overpayment reconciliation with DB-level `UNIQUE` idempotency and distributed lease locking (`@orbitcollect/db`)
- Domain-bound, replay-protected Ed25519 wallet challenge authentication against the on-chain vault owner
- Strict withdrawal verification requiring both a direct `withdraw()` envelope invocation on the vault contract and a matching SAC outflow event

### Market Fit
Target users for the single-merchant MVP architecture:
- Online marketplaces attributing per-order USDC checkouts into one treasury vault
- Small and medium businesses invoicing clients in USDC without manual spreadsheet matching
- NGOs and donation platforms tracking campaign-specific contributions in one vault

Unlike classic Stellar muxed accounts (`M...`), which only pool classic `G...` accounts, ORBITCOLLECT extends multiplexed attribution to Soroban smart-account vaults (`C...`). Unlike custodial gateways, merchants keep direct self-custody via `owner.require_auth()`.

### Technical Architecture
- **Smart Contract:** Rust, `soroban-sdk 30.0.0`, `stellar-cli 30.0.1` (`wasm32v1-none`, 3,715 bytes optimized)
- **Protocol Library (`@orbitcollect/stellar-core`):** `@stellar/stellar-sdk 17.5.0`, `W...` encode/decode/validation, SAC `transfer` event parser, envelope withdrawal verifier, stroop reconciliation engine
- **Database & Indexer (`@orbitcollect/db`, `@orbitcollect/indexer`):** PostgreSQL/Supabase with RLS enabled on all tables + local `node:sqlite` fallback (disabled on Vercel serverless so missing `DATABASE_URL` fails fast); idempotent RPC `getEvents` sync with DB lease lock
- **Web App (`@orbitcollect/web`):** Next.js 16.5.1, React 19.3.1, Tailwind CSS 4.3.5, `@creit.tech/stellar-wallets-kit 2.8.0`, QR checkout at `/pay/[id]`

### Honest Synchronization Model
Protocol 30 SAC transfers to `W...` addresses do not invoke a callback inside `OrbitCollectVault`. In serverless deployments, indexing runs via:
- Bounded 10-second polling while `/pay/[id]` is open on a `PENDING` or `PARTIAL` invoice
- Manual **Sync Testnet Events** button (`POST /api/indexer/sync`)
- Optional `CRON_SECRET`-protected `GET /api/cron/sync` endpoint
- Optional self-hosted continuous worker (`apps/indexer`)

---

## Verified On-Chain Evidence (Stellar Testnet — Protocol 30)
- **Network:** `Test SDF Network ; September 2015`
- **USDC Asset / Issuer:** `USDC` / `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`
- **USDC SAC Contract:** `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`
- **Vault Contract (`OrbitCollectVault`):** `CBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYRPAK`
- **Vault Owner:** `GBZHERUI7KMISXENDTFLUZDUOF5F3YSUAGM2KGC3TJ2E7BLSGMY2PL5W`
- **Reproducible WASM SHA-256:** `a549c3092ea6f86730b858b0e16f2d70687d340bdc1e911d8c9512f99fbbdb7b`
- **Verified Balance (2026-12-26, ledger `6456339`):** `13.15 USDC` (`131500000` stroops)
- **Horizon-Verified Transactions (2026-12-15, re-checked `successful: true` on 2026-12-26):**
  - WASM Upload (`6265258`): `f5b3f45341b3fdaf4964c896aa92c5f75a499d9c3bc69e9214eefd92bae9e5c2`
  - Contract Deploy (`6265263`): `4e2b9ef53e4cdc6edcd3f74d348c556fec84f74c9f6e97f0d7ad726f78d26195`
  - Spike Payment 1 (`1.25 USDC`, `muxedId=100001`, `6265282`): `e5cd4b2ae7abb631326c6c58a38b72d87c5457b735f858776e3a140918cee886`
  - Spike Payment 2 (`2.50 USDC`, `muxedId=100002`, `6265284`): `5121706a203cbb6f2c50aa7280a4d4024dfe9238c84cbfe73e8ef24b5f24c642`
  - Owner Withdrawal (`1.00 USDC`, `6265304`): `73e7631d342d47a065452164dab74ca6ae91299b404ebb264617be1d57c26bb9`
  - E2E Invoice 1 (`1.10 USDC`, `PAID`, `6265723`): `e4d432e24fca9903ebd59cdfdfe9c0de264bc8fb08194b2470749daa26002e0a`
  - E2E Invoice 2 Installment 1 (`0.75 USDC`, `PARTIAL`, `6265732`): `7b1fec4d0ec3508a70cbfb25db9d98ca949dbcf4fa09570845a4e251210ed161`
  - E2E Invoice 2 Installment 2 (`1.25 USDC`, `PAID`, `6265738`): `a2f8df2233cee94efc3cd1aeddbe5ec2bc0177d93dfa2c7b06c4feca7a16ff41`

---

## 2–3 Minute Demo Video Script

1. **0:00–0:25 — Problem & Thesis:** Show the ORBITCOLLECT dashboard and the 4-step Protocol 30 architecture strip. Explain why merchants need per-invoice attribution without deploying thousands of contracts or relying on fragile free-text memos.
2. **0:25–0:55 — One Vault, Unique `W...` Addresses:** Point to the single deployed `OrbitCollectVault` (`CBZAE6...OYRPAK`) and live on-chain balance. Create two invoices, showing two different `uint64` muxed IDs and `W...` addresses decoded to the same base contract.
3. **0:55–1:40 — Real Testnet Payment & Partial → Paid Reconciliation:** Open `/pay/[id]` for Invoice B, show the QR code and `W...` address, send an installment (`0.75 USDC`), click/watch **Verify On-Chain Status** flip to `PARTIAL`, then send the remaining `1.25 USDC` and show it reconcile to `PAID` with clickable Stellar Expert explorer links.
4. **1:40–2:05 — Idempotency & Architecture Honesty:** Trigger **Sync Testnet Events** again to show `processedCount: 0` (zero duplicate credits). State clearly that Protocol 30 transfers settle on-chain into SAC/vault custody and reconciliation runs off-chain via `getEvents` (`to_muxed_id`).
5. **2:05–2:35 — Owner-Authorized Withdrawal:** Switch to **Vault & Withdrawals**, explain `owner.require_auth()` on Soroban and envelope verification on the API, show the confirmed withdrawal transaction on Stellar Expert, and close with the GitHub repository link for independent reproduction.

---

## Final Submission Checklist
- [x] Public GitHub repository pushed and clean (`https://github.com/akash-mondal-1/orbitcollect`)
- [x] Reproducible Soroban contract build (`a549c309...bbdb7b`) and 5/5 unit tests
- [x] Clean-clone `npm ci && npm run test:contract && npm run test && npm run build` verified
- [x] Secret scan clean across working tree and git history
- [ ] **BLOCKED (User action):** Set `DATABASE_URL` (Supabase pooler URI) in Vercel Production env vars & redeploy to fix `EROFS: mkdir '/var/task/data'`
- [ ] **BLOCKED (User action):** Run `ORBITCOLLECT_BASE_URL=https://orbitcollect.vercel.app npm run demo:e2e` against live PostgreSQL production and add fresh RPC-visible tx hashes
- [ ] **BLOCKED (User action):** Run interactive Freighter Testnet wallet signing check in browser
- [ ] Record & attach 2–3 minute demo video on DoraHacks
