# ORBITCOLLECT — DoraHacks Submission Package

All links, metrics, and transaction hashes below were verified live against **Vercel Production + Supabase PostgreSQL + Stellar Testnet (Protocol 30)** on **2026-12-26**.

---

## Form Fields (Copy-Paste Ready)

- **Build Name:** `ORBITCOLLECT`
- **Brief Description:** One smart account, thousands of payment addresses, zero manual reconciliation. Self-custodial USDC invoicing and automated reconciliation on Stellar Protocol 30 (`CAP-84` muxed contract addresses).
- **Tags:** `Stellar`, `Soroban`, `Protocol 30`, `Payments`, `USDC`, `Invoicing`, `Developer Tools`, `Next.js`
- **Logo File:** `apps/web/public/logo.svg`
- **Banner File:** `docs/assets/banner.svg`
- **Website URL:** `https://orbitcollect.vercel.app/`
- **Protocol 30 Proof Lab URL:** `https://orbitcollect.vercel.app/proof-lab`
- **Public Checkout Example (`PAID`):** `https://orbitcollect.vercel.app/pay/ed75a785-0db8-4937-9c94-5eb7cfbecf8a`
- **Public Installment Checkout Example (`PARTIAL → PAID`):** `https://orbitcollect.vercel.app/pay/f801eac3-f96b-4839-a4f6-a5bdc9e1abda`
- **Public Overpayment Example (`OVERPAID`):** `https://orbitcollect.vercel.app/pay/f7af7926-2ba2-4769-abf0-3fa554bdb303`
- **GitHub URL:** `https://github.com/akash-mondal-1/orbitcollect`
- **CI Verification URL:** `https://github.com/akash-mondal-1/orbitcollect/actions/workflows/ci.yml`
- **Deployed Testnet Vault:** `https://lab.stellar.org/r/testnet/contract/CBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYRPAK`

---

## Detailed Project Description

### Problem Statement
Merchants, marketplaces, payment platforms, and NGOs accepting USDC on smart-contract accounts struggle to attribute incoming payments to individual invoices. Deploying one contract per invoice fragments balances and adds deployment overhead, while relying on free-text memos breaks when payers omit memos or transfer tokens via Soroban Stellar Asset Contract (SAC) calls.

### Solution
ORBITCOLLECT pairs a single deployed Soroban smart contract (`OrbitCollectVault`, `soroban-sdk 30.0.0`) with **Stellar Protocol 30 (Bell) / CAP-84 muxed contract addresses (`W...`)**:
1. Each invoice gets a unique `uint64` muxed ID encoded into a valid `W...` address pointing to the single base `C...` vault.
2. Customers send official Stellar Testnet USDC directly to `W...` via SAC `transfer`.
3. Stellar settles the funds into the pooled vault balance and emits a SAC `transfer` event containing `to_muxed_id`.
4. ORBITCOLLECT's idempotent indexer extracts `to_muxed_id`, verifies token/vault/amount, and reconciles the invoice (`PENDING → PARTIAL → PAID / OVERPAID`) in PostgreSQL inside atomic transactions.
5. Only the on-chain vault owner can withdraw settled USDC (`owner.require_auth()`).

### Innovation
ORBITCOLLECT does not claim to have invented muxed addresses—Protocol 30 / CAP-84 provides the primitive. Our contribution is turning it into a complete, verifiable, self-custodial merchant payment workflow:
- Shared smart-account custody + unique `W...` address allocation (`@orbitcollect/stellar-core`)
- Interactive **Protocol 30 Proof Lab** (`/proof-lab`) allowing judges to encode/decode `W...` addresses and re-verify live Soroban RPC + Horizon transactions in one click
- Deterministic integer-stroop partial/exact/overpayment reconciliation with DB `UNIQUE` idempotency and lease-fenced checkpoints (`sync_lock_owner`)
- Domain-bound, replay-protected Ed25519 wallet challenge authentication against on-chain `vault.owner()`
- Strict withdrawal verification confirming both a direct `withdraw()` envelope invocation on the vault and a matching SAC outflow event

### Market Fit
Primary target: merchants and payment platforms on Stellar needing reliable per-invoice attribution into a single smart-account treasury vault. Secondary: marketplaces, NGOs/donation platforms, and subscription businesses. Compared to classic `M...` muxed accounts (classic `G...` only), ORBITCOLLECT enables programmable Soroban vault custody; compared to custodial gateways, merchants retain self-custody. *(Business model hypotheses are documented honestly in `docs/MARKET_FIT.md`.)*

### Technical Architecture & Verification
- **Smart Contract:** Rust, `soroban-sdk 30.0.0`, `stellar-cli 30.0.1` (`wasm32v1-none`, 3,715 bytes, reproducible hash `a549c3092ea6f86730b858b0e16f2d70687d340bdc1e911d8c9512f99fbbdb7b`)
- **Production Stack:** Next.js 16.5.1 + React 19.3.1 on Vercel + **Supabase PostgreSQL** (`storageDriver: "postgres"`, RLS enabled on all 6 tables)
- **Synchronization Model (Honest):** Protocol 30 SAC transfers do not trigger a recipient contract callback. Production sync runs via 10s checkout polling on `/pay/[id]`, manual **Sync Testnet Events**, optional `CRON_SECRET`-protected `GET /api/cron/sync`, or self-hosted `apps/indexer`.
- **Verified Live Production E2E (2026-12-26):**
  - Exact `1.00 USDC` (`INV-PROD-725943-A`, `PAID`): `ea211b51a562e5783cb603750321d0ad53501b6ddc371bbcc2a45752d3f56557` (ledger `6457219`)
  - Installment 1 `0.75 USDC` (`INV-PROD-725943-B`, `PARTIAL`): `5c7697ad9ff2af314fb391d95b9a8f6b1459aa9d620d7ab38a573e614ce49508` (ledger `6457222`)
  - Overpayment `1.10 USDC` (`INV-PROD-725943-C`, `OVERPAID`): `b8ffbd06a1f0d94e27685dd3ad571c6b38eef62394bcfcdc564ce6d3e4b0ec91` (ledger `6457226`)
  - Installment 2 `1.25 USDC` (`INV-PROD-725943-B`, `PAID`): `5286d2f78abc146771af9db0b73b23c46ba2a938813271c40a55f66e8203bc27` (ledger `6457233`)
  - Replay idempotency from ledger `6457219`: `eventsFetched: 4, processedCount: 0, duplicateCount: 4`
  - Owner withdrawal `0.50 USDC` (`CONFIRMED`): `1d7800a60aa743f924a302c5f9d107d147b5a010065e9938a874384e7fa8716a` (ledger `6457237`)
  - Security checks: bogus withdrawal hash → `400`, unrelated deposit hash → `400`, unauth `POST /api/invoices` → `401`, unauth `POST /api/withdrawals` → `401`, unauth custom `startLedger` → `401`

### Known Limitations
- Single-merchant MVP (`OrbitCollectVault` per instance)
- Interactive browser wallet extension popup signing (Freighter/xBull) should be verified in a user's browser; script-based Ed25519 signing verified all real Testnet payments & withdrawal
- Public Soroban RPC retains raw events for ~7 days (`120,960` ledgers)
- No external third-party smart-contract audit; Testnet MVP only

---

## 2–3 Minute Demo Video Script

- **0:00–0:15:** Show the attribution problem on shared smart-account vaults.
- **0:15–0:35:** Introduce ORBITCOLLECT on `https://orbitcollect.vercel.app/` (`storageDriver: postgres`, single vault `CBZAE6...OYRPAK`).
- **0:35–1:00:** Open **Protocol 30 Proof Lab** (`/proof-lab`) and decode two live `W...` addresses (`354904150088`, `687912645414`) proving they map to the exact same base `C...` contract.
- **1:00–1:30:** Show live `INV-PROD-725943-A` (`PAID`), `INV-PROD-725943-B` (`0.75 PARTIAL → 1.25 PAID`), and `INV-PROD-725943-C` (`1.10 OVERPAID`) on `/pay/[id]` with QR codes and Stellar Expert explorer links.
- **1:30–1:55:** Click **Verify Live** in Proof Lab showing `Horizon: OK · RPC: SUCCESS` on the fresh 2026-12-26 transactions.
- **1:55–2:15:** Switch to **Vault & Withdrawals** showing verified `0.50 USDC` owner withdrawal (`1d7800a6...716a`) and explain `owner.require_auth()` + `hasVaultWithdrawInvocation`.
- **2:15–2:40:** Show GitHub repo (`https://github.com/akash-mondal-1/orbitcollect`), passing GitHub Actions CI (PostgreSQL 16 + Soroban WASM build), and close with target users.

---

## Recommended Submission Screenshots
1. `docs/assets/dashboard.png` (populated live production dashboard)
2. `docs/assets/proof-lab.png` (interactive Proof Lab with live Horizon + RPC checks)
3. `docs/assets/checkout.png` (QR checkout with verified payment events)
4. `docs/assets/mobile-dashboard.png` (responsive mobile view)
