<p align="center">
  <img src="docs/assets/banner.svg" alt="ORBITCOLLECT — Stellar Protocol 30 Muxed Payment Vault" width="100%" />
</p>

<h1 align="center">ORBITCOLLECT</h1>

<p align="center">
  <strong>One Smart Account. Thousands of Payment Addresses. Zero Manual Reconciliation.</strong><br/>
  Self-custodial USDC invoice collection and automated reconciliation on <strong>Stellar Protocol 30 (Bell / CAP-84)</strong>.
</p>

<p align="center">
  <a href="https://github.com/akash-mondal-1/orbitcollect/actions/workflows/ci.yml">
    <img src="https://github.com/akash-mondal-1/orbitcollect/actions/workflows/ci.yml/badge.svg" alt="CI Status" />
  </a>
  <a href="https://orbitcollect.vercel.app/">Live App</a> ·
  <a href="https://orbitcollect.vercel.app/proof-lab">Protocol 30 Proof Lab</a> ·
  <a href="docs/QUICKSTART.md">Quickstart</a> ·
  <a href="docs/ONCHAIN_EVIDENCE.md">On-Chain Evidence</a> ·
  <a href="SECURITY.md">Security</a> ·
  <a href="docs/SUBMISSION_PACKAGE.md">Submission Kit</a>
</p>

---

## Product Screenshots

| Merchant Dashboard (`/`) | Protocol 30 Proof Lab (`/proof-lab`) |
|---|---|
| ![ORBITCOLLECT Merchant Dashboard](docs/assets/dashboard.png) | ![ORBITCOLLECT Protocol 30 Proof Lab](docs/assets/proof-lab.png) |

| Invoice QR Checkout (`/pay/[id]`) |
|---|
| ![ORBITCOLLECT Checkout](docs/assets/checkout.png) |

*(Screenshots captured from the running production build against live Stellar Testnet RPC and Horizon on 2026-12-26.)*

---

## What ORBITCOLLECT Does in 30 Seconds

Merchants, marketplaces, and NGOs accepting USDC on smart-contract accounts need per-invoice payment attribution without deploying thousands of separate contracts or relying on fragile free-text memos.

**ORBITCOLLECT** solves this with a single deployed `OrbitCollectVault` Soroban smart contract and **Protocol 30 (`W...`) muxed contract addresses**:
1. Every invoice receives a unique `uint64` muxed ID encoded into a `W...` address pointing to the single base `C...` vault.
2. Customers send official Stellar Testnet USDC directly to that `W...` address via Stellar Asset Contract (SAC) `transfer`.
3. Stellar settles the funds into the pooled vault balance and emits a SAC `transfer` event containing `to_muxed_id`.
4. An idempotent indexer verifies the event and reconciles the invoice (`PENDING → PARTIAL → PAID / OVERPAID`) using exact integer stroop arithmetic.
5. Only the on-chain vault owner can withdraw settled USDC (`owner.require_auth()`).

> **Important On-Chain / Off-Chain Boundary:** Transferring tokens to a Protocol 30 `W...` address does **not** invoke a callback inside `OrbitCollectVault`. Payment settlement and token custody are **on-chain**; event indexing and invoice status updates are **off-chain**.

---

## Architecture

```mermaid
flowchart LR
    M["Merchant Dashboard<br/>(Next.js + Wallets Kit)"] -->|1. Create invoice| API["Next.js API & DB<br/>(PostgreSQL / SQLite)"]
    API -->|2. Unique W... address| M
    C["Customer Wallet / CLI"] -->|3. SAC transfer(W...)| SAC["Official USDC SAC"]
    SAC -->|Settlement & custody| V["OrbitCollectVault (C...)<br/>(soroban-sdk 30.0.0)"]
    SAC -->|4. Event: to_muxed_id| RPC["Stellar Testnet RPC<br/>(getEvents / getTx)"]
    RPC -->|5. Lease-fenced sync| IDX["Indexer<br/>(API / Auto-poll / Worker)"]
    IDX -->|6. Idempotent update| API
    M -->|7. Owner-signed withdraw()| V
```

---

## Feature & Verification Status

| Feature | Status | Details |
|---|---|---|
| `OrbitCollectVault` Soroban contract (`soroban-sdk 30.0.0`) | **Verified** | Deployed at [`CBZAE6...OYRPAK`](https://lab.stellar.org/r/testnet/contract/CBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYRPAK); reproducible WASM hash `a549c309...bbdb7b`; 5/5 unit tests pass |
| Protocol 30 `W...` encode/decode & stroop math (`@orbitcollect/stellar-core`) | **Verified** | 7/7 unit tests pass (including `XdrString` withdrawal envelope verification) |
| Protocol 30 Proof Lab (`/proof-lab`) | **Verified** | DB-independent read-only live RPC state, interactive `W...` encoder/decoder, live Horizon tx checker |
| Idempotent DB & lease-fenced indexer (`@orbitcollect/db`) | **Verified (SQLite + Live PG16 CI)** | Single-use auth nonces, `sync_lock_owner` fencing tokens, retention gap warnings, Supabase RLS; passed live PostgreSQL 16 in [CI run `51985803759`](https://github.com/akash-mondal-1/orbitcollect/actions/runs/51985803759) |
| Live Vercel Deployment (`https://orbitcollect.vercel.app/`) | **Action Required** | `/` and `/proof-lab` work DB-free; DB-backed API routes require `DATABASE_URL` (Supabase pooler URI) in Vercel Production env vars |
| Interactive browser wallet signing (Freighter/xBull) | **Requires User Test** | Script-based Ed25519 Testnet signing verified; extension popup signing requires an interactive browser wallet |

---

## Quickstart (Local SQLite Mode)

```bash
git clone https://github.com/akash-mondal-1/orbitcollect.git
cd orbitcollect
npm ci
cp .env.example .env
# Generate AUTH_SESSION_SECRET and MERCHANT_API_KEY in .env (see docs/QUICKSTART.md)
npm run test:contract
npm run test
npm run build
npm run start
```

Open `http://localhost:3000` (Dashboard) or `http://localhost:3000/proof-lab` (Protocol 30 Proof Lab).

---

## On-Chain Evidence (Stellar Testnet — Protocol 30)

- **Network:** `Test SDF Network ; September 2015`
- **USDC Asset / Issuer:** `USDC` / `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`
- **USDC SAC Contract:** `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`
- **Deployed `OrbitCollectVault`:** `CBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYRPAK` ([Stellar Lab](https://lab.stellar.org/r/testnet/contract/CBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYRPAK))
- **Owner:** `GBZHERUI7KMISXENDTFLUZDUOF5F3YSUAGM2KGC3TJ2E7BLSGMY2PL5W`
- **Live Balance (2026-12-26):** `13.15 USDC` (`131500000` stroops)

All 8 original 2026-12-15 transactions remain verified `successful: true` on Horizon Testnet (see [`docs/ONCHAIN_EVIDENCE.md`](docs/ONCHAIN_EVIDENCE.md) for hashes, ledgers, RPC retention window notes, and independent verification commands).

---

## Documentation Suite

- [`docs/QUICKSTART.md`](docs/QUICKSTART.md) — Fast judge & developer reproduction guide
- [`docs/PROTOCOL30.md`](docs/PROTOCOL30.md) — `W...` strkey format & SAC `transfer` event structure
- [`docs/ONCHAIN_EVIDENCE.md`](docs/ONCHAIN_EVIDENCE.md) — Verified contract IDs, tx hashes & verification commands
- [`docs/MARKET_FIT.md`](docs/MARKET_FIT.md) — Target users, fair alternatives comparison & hypotheses
- [`docs/BENCHMARKS.md`](docs/BENCHMARKS.md) — Reproducible synthetic local CPU measurements
- [`docs/TESTING.md`](docs/TESTING.md) — Test suites & verification matrix
- [`SECURITY.md`](SECURITY.md) — Threat model, auth design, RLS & `npm audit` analysis
- [`docs/SUBMISSION_PACKAGE.md`](docs/SUBMISSION_PACKAGE.md) — DoraHacks copy, links & 2–3 minute demo script

---

## Known Limitations

1. **Single-merchant MVP:** One `OrbitCollectVault` contract per deployment.
2. **Production DB configuration:** Vercel requires `DATABASE_URL` (Supabase pooler URI); serverless SQLite fallback is intentionally disabled.
3. **Serverless indexing model:** Vercel does not run a permanent background daemon; sync uses bounded 10s checkout polling on `/pay/[id]`, manual dashboard trigger, optional `CRON_SECRET` cron (`GET /api/cron/sync`), or self-hosted `apps/indexer`.
4. **RPC event retention:** Public Soroban RPC retains ~7 days (`120,960` ledgers); `syncVaultEventsOnce` surfaces explicit gap warnings when pruned.
5. **Security & audit status:** No external third-party smart-contract audit has been performed; Testnet MVP only.

---

## License & Attribution

MIT License — see [`LICENSE`](LICENSE). Built with official Stellar SDKs (`soroban-sdk`, `@stellar/stellar-sdk`, `@creit.tech/stellar-wallets-kit`). ORBITCOLLECT is an independent hackathon project and is not affiliated with or endorsed by the Stellar Development Foundation.
