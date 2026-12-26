# On-Chain Evidence & Independent Verification

All identifiers below were genuinely executed and independently verified on **Stellar Testnet (Protocol 30)**.

- **Network:** Stellar Testnet (`Test SDF Network ; September 2015`, `protocolVersion: 30`)
- **Official Testnet USDC Asset:** `USDC` issued by `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`
- **USDC Stellar Asset Contract (SAC):** `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`
- **Deployed `OrbitCollectVault`:** `CBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYRPAK` ([Stellar Lab](https://lab.stellar.org/r/testnet/contract/CBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYRPAK))
- **Configured Owner (`__constructor`):** `GBZHERUI7KMISXENDTFLUZDUOF5F3YSUAGM2KGC3TJ2E7BLSGMY2PL5W`
- **Reproducible WASM SHA-256 Hash:** `a549c3092ea6f86730b858b0e16f2d70687d340bdc1e911d8c9512f99fbbdb7b` (`3,715` bytes)
- **Live Vault Balance (after 2026-12-26 prod E2E):** `16.75 USDC` (`167500000` stroops)

---

## 1. Live Production E2E Evidence (`https://orbitcollect.vercel.app/`, 2026-12-26)

Executed directly against **Vercel Production + Supabase PostgreSQL** (`storageDriver: "postgres"`). Verifiable on **both live Soroban RPC and Horizon Testnet** (within RPC's 7-day / `120,960`-ledger retention window):

| Scenario | Invoice / Muxed ID / `W...` Address | Amount | Ledger | Transaction Hash | Result |
|---|---|---:|---:|---|---|
| **A — Exact Payment** | [`INV-PROD-725943-A`](https://orbitcollect.vercel.app/pay/ed75a785-0db8-4937-9c94-5eb7cfbecf8a) (`354904150088`) | `1.00 USDC` | `6457219` | [`ea211b51a562e5783cb603750321d0ad53501b6ddc371bbcc2a45752d3f56557`](https://stellar.expert/explorer/testnet/tx/ea211b51a562e5783cb603750321d0ad53501b6ddc371bbcc2a45752d3f56557) | `PAID` (`10000000 / 10000000`) |
| **B.1 — Installment 1** | [`INV-PROD-725943-B`](https://orbitcollect.vercel.app/pay/f801eac3-f96b-4839-a4f6-a5bdc9e1abda) (`687912645414`) | `0.75 USDC` | `6457222` | [`5c7697ad9ff2af314fb391d95b9a8f6b1459aa9d620d7ab38a573e614ce49508`](https://stellar.expert/explorer/testnet/tx/5c7697ad9ff2af314fb391d95b9a8f6b1459aa9d620d7ab38a573e614ce49508) | `PARTIAL` (`7500000 / 20000000`) |
| **C — Overpayment** | [`INV-PROD-725943-C`](https://orbitcollect.vercel.app/pay/f7af7926-2ba2-4769-abf0-3fa554bdb303) (`727002905377`) | `1.10 USDC` | `6457226` | [`b8ffbd06a1f0d94e27685dd3ad571c6b38eef62394bcfcdc564ce6d3e4b0ec91`](https://stellar.expert/explorer/testnet/tx/b8ffbd06a1f0d94e27685dd3ad571c6b38eef62394bcfcdc564ce6d3e4b0ec91) | `OVERPAID` (`11000000 / 10000000`) |
| **B.2 — Installment 2** | [`INV-PROD-725943-B`](https://orbitcollect.vercel.app/pay/f801eac3-f96b-4839-a4f6-a5bdc9e1abda) (`687912645414`) | `1.25 USDC` | `6457233` | [`5286d2f78abc146771af9db0b73b23c46ba2a938813271c40a55f66e8203bc27`](https://stellar.expert/explorer/testnet/tx/5286d2f78abc146771af9db0b73b23c46ba2a938813271c40a55f66e8203bc27) | `PAID` (`20000000 / 20000000`) |
| **E — Owner Withdrawal** | `withdraw(USDC_SAC, GBZHER...PL5W, 5000000)` | `0.50 USDC` | `6457237` | [`1d7800a60aa743f924a302c5f9d107d147b5a010065e9938a874384e7fa8716a`](https://stellar.expert/explorer/testnet/tx/1d7800a60aa743f924a302c5f9d107d147b5a010065e9938a874384e7fa8716a) | `CONFIRMED` |

**Muxed Deposit Addresses (all decode to `CBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYRPAK`):**
- Invoice A (`354904150088`): `WBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYQAAAABJKD34QJCMDI`
- Invoice B (`687912645414`): `WBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYQAAAACQCVSPTEYOWW`
- Invoice C (`727002905377`): `WBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYQAAAACUUJP73EEH2W`

### Decoded Live Soroban RPC SAC `transfer` Events (Captured 2026-12-26)
```json
[
  {
    "eventId": "0027733544428249088-0000000000",
    "txHash": "ea211b51a562e5783cb603750321d0ad53501b6ddc371bbcc2a45752d3f56557",
    "ledger": 6457219,
    "ledgerClosedAt": "2026-12-26T18:29:15Z",
    "from": "GBK24UCLKLX2OBDBOAC2KMCAPPCBSUKKFF6W3G53ZGFE4YYTUX776PG4",
    "to": "CBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYRPAK",
    "assetLabel": "USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
    "amountStroops": "10000000",
    "toMuxedId": "354904150088"
  },
  {
    "eventId": "0027733557313089536-0000000000",
    "txHash": "5c7697ad9ff2af314fb391d95b9a8f6b1459aa9d620d7ab38a573e614ce49508",
    "ledger": 6457222,
    "ledgerClosedAt": "2026-12-26T18:29:30Z",
    "from": "GBK24UCLKLX2OBDBOAC2KMCAPPCBSUKKFF6W3G53ZGFE4YYTUX776PG4",
    "to": "CBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYRPAK",
    "assetLabel": "USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
    "amountStroops": "7500000",
    "toMuxedId": "687912645414"
  },
  {
    "eventId": "0027733574493036544-0000000000",
    "txHash": "b8ffbd06a1f0d94e27685dd3ad571c6b38eef62394bcfcdc564ce6d3e4b0ec91",
    "ledger": 6457226,
    "ledgerClosedAt": "2026-12-26T18:29:50Z",
    "from": "GBK24UCLKLX2OBDBOAC2KMCAPPCBSUKKFF6W3G53ZGFE4YYTUX776PG4",
    "to": "CBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYRPAK",
    "assetLabel": "USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
    "amountStroops": "11000000",
    "toMuxedId": "727002905377"
  },
  {
    "eventId": "0027733604557762560-0000000000",
    "txHash": "5286d2f78abc146771af9db0b73b23c46ba2a938813271c40a55f66e8203bc27",
    "ledger": 6457233,
    "ledgerClosedAt": "2026-12-26T18:30:25Z",
    "from": "GBK24UCLKLX2OBDBOAC2KMCAPPCBSUKKFF6W3G53ZGFE4YYTUX776PG4",
    "to": "CBZAE6K6MTVPDQZFTRGAMIEVB2XZ4ZLSLNHRD6LUUAGLYKU7O6OYRPAK",
    "assetLabel": "USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
    "amountStroops": "12500000",
    "toMuxedId": "687912645414"
  }
]
```

*(Note: Archived JSON snapshots alone are not independent blockchain proof—re-verify live on [`/proof-lab`](https://orbitcollect.vercel.app/proof-lab), Stellar Expert, or with the commands in Section 3.)*

---

## 2. Historical Deployment & Initial Verification (2026-12-15)

Verified `successful: true` on Horizon Testnet (re-checked 2026-12-26; pruned from public Soroban RPC past its ~7-day / `120,960`-ledger retention window):

| Action | Amount / Muxed ID | Ledger | Transaction Hash |
|---|---|---:|---|
| WASM Upload | `3,715` bytes | `6265258` | [`f5b3f45341b3fdaf4964c896aa92c5f75a499d9c3bc69e9214eefd92bae9e5c2`](https://stellar.expert/explorer/testnet/tx/f5b3f45341b3fdaf4964c896aa92c5f75a499d9c3bc69e9214eefd92bae9e5c2) |
| Contract Deploy | `__constructor(owner)` | `6265263` | [`4e2b9ef53e4cdc6edcd3f74d348c556fec84f74c9f6e97f0d7ad726f78d26195`](https://stellar.expert/explorer/testnet/tx/4e2b9ef53e4cdc6edcd3f74d348c556fec84f74c9f6e97f0d7ad726f78d26195) |
| Spike Payment #1 | `1.25 USDC` (`100001`) | `6265282` | [`e5cd4b2ae7abb631326c6c58a38b72d87c5457b735f858776e3a140918cee886`](https://stellar.expert/explorer/testnet/tx/e5cd4b2ae7abb631326c6c58a38b72d87c5457b735f858776e3a140918cee886) |
| Spike Payment #2 | `2.50 USDC` (`100002`) | `6265284` | [`5121706a203cbb6f2c50aa7280a4d4024dfe9238c84cbfe73e8ef24b5f24c642`](https://stellar.expert/explorer/testnet/tx/5121706a203cbb6f2c50aa7280a4d4024dfe9238c84cbfe73e8ef24b5f24c642) |
| Initial Withdrawal | `1.00 USDC` | `6265304` | [`73e7631d342d47a065452164dab74ca6ae91299b404ebb264617be1d57c26bb9`](https://stellar.expert/explorer/testnet/tx/73e7631d342d47a065452164dab74ca6ae91299b404ebb264617be1d57c26bb9) |
| Local E2E Invoice 1 | `1.10 USDC` (`193185518391`) | `6265723` | [`e4d432e24fca9903ebd59cdfdfe9c0de264bc8fb08194b2470749daa26002e0a`](https://stellar.expert/explorer/testnet/tx/e4d432e24fca9903ebd59cdfdfe9c0de264bc8fb08194b2470749daa26002e0a) |
| Local E2E Invoice 2 (1) | `0.75 USDC` (`220113144894`) | `6265732` | [`7b1fec4d0ec3508a70cbfb25db9d98ca949dbcf4fa09570845a4e251210ed161`](https://stellar.expert/explorer/testnet/tx/7b1fec4d0ec3508a70cbfb25db9d98ca949dbcf4fa09570845a4e251210ed161) |
| Local E2E Invoice 2 (2) | `1.25 USDC` (`220113144894`) | `6265738` | [`a2f8df2233cee94efc3cd1aeddbe5ec2bc0177d93dfa2c7b06c4feca7a16ff41`](https://stellar.expert/explorer/testnet/tx/a2f8df2233cee94efc3cd1aeddbe5ec2bc0177d93dfa2c7b06c4feca7a16ff41) |

---

## 3. Independent Verification Commands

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

# 2. Fetch fresh decoded SAC transfer events directly from Soroban RPC
node -e "
const { fetchVaultTransferEvents, STELLAR_TESTNET_DEFAULTS } = require('./packages/stellar-core/dist/src/index.js');
fetchVaultTransferEvents({
  rpcUrl: STELLAR_TESTNET_DEFAULTS.rpcUrl,
  vaultContractId: STELLAR_TESTNET_DEFAULTS.defaultVaultContractId,
  tokenContractId: STELLAR_TESTNET_DEFAULTS.usdcSacId,
  startLedger: 6457219,
}).then(r => console.log(r.events.map(e => ({ txHash: e.txHash, toMuxedId: e.toMuxedId?.toString(), amountStroops: e.amountStroops.toString() }))));
"

# 3. Verify production withdrawal invoked withdraw() on the vault and transferred USDC
node -e "
const { verifySubmittedWithdrawTransaction, STELLAR_TESTNET_DEFAULTS } = require('./packages/stellar-core/dist/src/index.js');
verifySubmittedWithdrawTransaction({
  rpcUrl: STELLAR_TESTNET_DEFAULTS.rpcUrl,
  txHash: '1d7800a60aa743f924a302c5f9d107d147b5a010065e9938a874384e7fa8716a',
  expectedVaultContractId: STELLAR_TESTNET_DEFAULTS.defaultVaultContractId,
  expectedTokenContractId: STELLAR_TESTNET_DEFAULTS.usdcSacId,
}).then(w => console.log({ ...w, amountStroops: w.amountStroops.toString() }));
"
```
