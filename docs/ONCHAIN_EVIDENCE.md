# On-Chain Evidence & Independent Verification

All on-chain identifiers below were generated, executed, and independently verified against **Stellar Testnet (Protocol 30)** via both Soroban RPC (`https://soroban-testnet.stellar.org`) and Horizon (`https://horizon-testnet.stellar.org`).

- **Network:** Stellar Testnet (`Test SDF Network ; September 2015`, `protocolVersion: 30`)
- **Official Testnet USDC Asset:** `USDC` issued by `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`
- **USDC Stellar Asset Contract (SAC):** `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`

---

## 1. Deployed Smart Contract (`OrbitCollectVault`)

- **Contract ID:** `CBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYRPAK`
- **Stellar Lab Explorer:** https://lab.stellar.org/r/testnet/contract/CBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYRPAK
- **Configured Owner (`__constructor`):** `GBZHERUI7KMISXENDTFLUZDUOF5F3YSUAGM2KGC3TJ2E7BLSGMY2PL5W`
- **WASM Upload Tx:** [`f5b3f45341b3fdaf4964c896aa92c5f75a499d9c3bc69e9214eefd92bae9e5c2`](https://stellar.expert/explorer/testnet/tx/f5b3f45341b3fdaf4964c896aa92c5f75a499d9c3bc69e9214eefd92bae9e5c2) (Ledger `6265258`)
- **Contract Deploy Tx:** [`4e2b9ef53e4cdc6edcd3f74d348c556fec84f74c9f6e97f0d7ad726f78d26195`](https://stellar.expert/explorer/testnet/tx/4e2b9ef53e4cdc6edcd3f74d348c556fec84f74c9f6e97f0d7ad726f78d26195) (Ledger `6265263`)
- **Reproducible WASM SHA-256 Hash:** `a549c3092ea6f86730b858b0e16f2d70687d340bdc1e911d8c9512f99fbbdb7b` (`3,715` bytes)

### Verify Reproducible Contract Build
```bash
cd contracts/vault
stellar contract build
# Output Wasm Hash matches a549c3092ea6f86730b858b0e16f2d70687d340bdc1e911d8c9512f99fbbdb7b
```

---

## 2. Verified Testnet Transactions

### Phase I Technical Feasibility Spike
| Action | Muxed ID & `W...` Address | Amount | Ledger | Transaction Hash |
|---|---|---:|---:|---|
| Spike Payment #1 | `100001` (`WBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYQAAAAAAAAAMGUEEYO`) | `1.25 USDC` | `6265282` | [`e5cd4b2ae7abb631326c6c58a38b72d87c5457b735f858776e3a140918cee886`](https://stellar.expert/explorer/testnet/tx/e5cd4b2ae7abb631326c6c58a38b72d87c5457b735f858776e3a140918cee886) |
| Spike Payment #2 | `100002` (`WBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYQAAAAAAAAAMGUJVLO`) | `2.50 USDC` | `6265284` | [`5121706a203cbb6f2c50aa7280a4d4024dfe9238c84cbfe73e8ef24b5f24c642`](https://stellar.expert/explorer/testnet/tx/5121706a203cbb6f2c50aa7280a4d4024dfe9238c84cbfe73e8ef24b5f24c642) |
| Owner Withdrawal | `withdraw(USDC_SAC, GBZHER...PL5W, 10000000)` | `1.00 USDC` | `6265304` | [`73e7631d342d47a065452164dab74ca6ae91299b404ebb264617be1d57c26bb9`](https://stellar.expert/explorer/testnet/tx/73e7631d342d47a065452164dab74ca6ae91299b404ebb264617be1d57c26bb9) |

### End-to-End Application Reconciliation Run
| Action | Muxed ID & `W...` Address | Amount | Ledger | Transaction Hash |
|---|---|---:|---:|---|
| E2E Invoice 1 (Exact `PAID`) | `193185518391` (`WBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYQAAAAAWPVQITG7TNC`) | `1.10 USDC` | `6265723` | [`e4d432e24fca9903ebd59cdfdfe9c0de264bc8fb08194b2470749daa26002e0a`](https://stellar.expert/explorer/testnet/tx/e4d432e24fca9903ebd59cdfdfe9c0de264bc8fb08194b2470749daa26002e0a) |
| E2E Invoice 2 Installment 1 (`PARTIAL`) | `220113144894` (`WBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYQAAAAAZT7RAMHYYNM`) | `0.75 USDC` | `6265732` | [`7b1fec4d0ec3508a70cbfb25db9d98ca949dbcf4fa09570845a4e251210ed161`](https://stellar.expert/explorer/testnet/tx/7b1fec4d0ec3508a70cbfb25db9d98ca949dbcf4fa09570845a4e251210ed161) |
| E2E Invoice 2 Installment 2 (`PAID`) | `220113144894` (`WBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYQAAAAAZT7RAMHYYNM`) | `1.25 USDC` | `6265738` | [`a2f8df2233cee94efc3cd1aeddbe5ec2bc0177d93dfa2c7b06c4feca7a16ff41`](https://stellar.expert/explorer/testnet/tx/a2f8df2233cee94efc3cd1aeddbe5ec2bc0177d93dfa2c7b06c4feca7a16ff41) |

*(Audit check on **2026-12-26** at Testnet ledger `6456339`, RPC retention window `6335380..6456339`: all 8 original 2026-12-15 transactions remain confirmed `successful: true` on Horizon Testnet, while Soroban RPC has pruned them past its ~7-day / 120,960-ledger event window. Live vault state at ledger `6456339`: owner `GBZHERUI7KMISXENDTFLUZDUOF5F3YSUAGM2KGC3TJ2E7BLSGMY2PL5W`, balance `131500000` stroops / `13.15 USDC`. Judges can generate fresh RPC-visible Testnet transactions at any time via `npm run demo:e2e` or `npm run pay:testnet`.)*

---

## 3. Independent Verification Commands

Run directly from the repository root after `npm install && npm run build`:

```bash
# 1. Verify live on-chain vault owner & USDC balance
node -e "
const { readVaultOnChainState, STELLAR_TESTNET_DEFAULTS } = require('./packages/stellar-core/dist/src/index.js');
readVaultOnChainState({
  rpcUrl: STELLAR_TESTNET_DEFAULTS.rpcUrl,
  networkPassphrase: STELLAR_TESTNET_DEFAULTS.networkPassphrase,
  vaultContractId: STELLAR_TESTNET_DEFAULTS.defaultVaultContractId,
  tokenContractId: STELLAR_TESTNET_DEFAULTS.usdcSacId,
}).then(s => console.log({ ...s, balanceStroops: s.balanceStroops.toString() }));
"

# 2. Verify a W... muxed contract address decodes to the vault contract + muxed ID
node -e "
const { decodeMuxedContractAddress } = require('./packages/stellar-core/dist/src/index.js');
console.log(decodeMuxedContractAddress('WBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYQAAAAAAAAAMGUEEYO'));
"

# 3. Verify withdrawal tx invoked withdraw() on the vault and transferred USDC
node -e "
const { verifySubmittedWithdrawTransaction, STELLAR_TESTNET_DEFAULTS } = require('./packages/stellar-core/dist/src/index.js');
verifySubmittedWithdrawTransaction({
  rpcUrl: STELLAR_TESTNET_DEFAULTS.rpcUrl,
  txHash: '73e7631d342d47a065452164dab74ca6ae91299b404ebb264617be1d57c26bb9',
  expectedVaultContractId: STELLAR_TESTNET_DEFAULTS.defaultVaultContractId,
  expectedTokenContractId: STELLAR_TESTNET_DEFAULTS.usdcSacId,
}).then(w => console.log({ ...w, amountStroops: w.amountStroops.toString() }));
"
```
