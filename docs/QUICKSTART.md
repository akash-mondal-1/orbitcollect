# ORBITCOLLECT Quickstart (Judge & Developer Guide)

## Prerequisites
- Node.js `>= 22.13` (tested on `v24.14.1`)
- npm `>= 10`
- Optional (only for rebuilding/testing the Soroban contract): Rust + `wasm32v1-none` target + `stellar-cli >= 30.0.0`

## 1. Install & Configure (Local SQLite Mode — No Cloud Account Required)

```bash
git clone https://github.com/akash-mondal-1/orbitcollect.git
cd orbitcollect
npm ci
cp .env.example .env
```

Generate local secrets (required for `npm run demo:e2e` and API-key sign-in):
```bash
node -e "console.log('AUTH_SESSION_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log('MERCHANT_API_KEY=oc_local_' + require('crypto').randomBytes(16).toString('hex'))"
```
Paste those into `.env`. Leave `DATABASE_URL` commented out to use local SQLite (`./data/orbitcollect.db`).

## 2. Verify Tests & Build

```bash
npm run test:contract   # 5 Soroban Rust unit tests
npm run test            # 7 stellar-core + 2 db tests + web tsc
npm run build           # packages + indexer + Next.js production build
```

## 3. Run Locally

```bash
npm run start
```
Open:
- Dashboard: `http://localhost:3000`
- Protocol 30 Proof Lab (no DB needed): `http://localhost:3000/proof-lab`

## 4. Run a Real Stellar Testnet End-to-End Test

With the server running and `MERCHANT_API_KEY` set in `.env`:
```bash
npm run demo:e2e
```
This script funds an ephemeral Testnet payer via Friendbot, acquires genuine Testnet USDC on the Testnet SDEX (`pathPaymentStrictReceive`), sends exact + partial + completion USDC transfers to two distinct `W...` addresses, syncs the indexer, and asserts `PARTIAL → PAID` and idempotency.

## 5. Deploy Your Own Vault (Optional)

```bash
cd contracts/vault
stellar contract build
stellar contract deploy \
  --wasm target/wasm32v1-none/release/orbitcollect_vault.wasm \
  --source-account <YOUR_TESTNET_SECRET_OR_ALIAS> \
  --network testnet \
  -- \
  --owner <YOUR_PUBLIC_G_ADDRESS>
```
Set the returned `C...` contract ID as `VAULT_CONTRACT_ID` and `NEXT_PUBLIC_VAULT_CONTRACT_ID` in `.env`.
