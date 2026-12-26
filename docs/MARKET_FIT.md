# Market Fit & Architectural Positioning

## 1. Target Users

**Primary Audience (MVP Focus):**
- Merchants and payment platforms operating on Stellar that need to attribute many incoming USDC payments to individual invoices or customer references inside a single smart-account treasury vault.

**Secondary Audiences:**
- Online marketplaces attributing per-order buyer settlements
- Donation platforms and NGOs tracking campaign-specific contributions
- Subscription and service businesses invoicing clients in USDC
- Treasury operators preferring one pooled contract balance over fragmented per-invoice contracts

## 2. Operational Problem

When a merchant receives many USDC payments on-chain:
- **Shared destination without identifiers** makes automated attribution difficult and shifts reconciliation into manual spreadsheets.
- **Free-text memos** can be omitted or unsupported in contract-to-contract and Stellar Asset Contract (SAC) `transfer` flows.
- **Per-invoice contract deployments** create additional deployment operations, state footprint, and fragmented balances across many addresses.
- **Partial payments and duplicate webhooks/events** cause billing mismatches if reconciliation is not deterministic and idempotent.

## 3. ORBITCOLLECT Workflow

ORBITCOLLECT uses **Stellar Protocol 30 (Bell) / CAP-84 muxed contract addresses (`W...`)** with a single deployed `OrbitCollectVault` (`C...`):
1. Merchant creates an invoice; ORBITCOLLECT allocates a unique `uint64` muxed ID and encodes a `W...` address.
2. Customer sends USDC directly to `W...` via SAC `transfer`.
3. Funds settle into the single base `C...` vault; the SAC event records `to_muxed_id`.
4. The indexer verifies the event and reconciles the invoice (`PENDING` → `PARTIAL` → `PAID` / `OVERPAID`) idempotently using exact integer stroop math.
5. Only the on-chain `owner` can withdraw funds (`owner.require_auth()`).

ORBITCOLLECT does **not** claim to have invented muxed addresses. Protocol 30 / CAP-84 defines the underlying `W...` capability; ORBITCOLLECT delivers the invoice ledger, idempotent event reconciliation, checkout UX, and verified withdrawal workflow around it.

## 4. Fair Comparison of Alternatives

Stellar supported payment identification before Protocol 30 (classic memos and classic `M...` muxed accounts under CAP-67). Each approach fits different constraints:

| Approach | Smart-Contract Custody | Per-Invoice Attribution | Key Trade-Offs |
|---|---|---|---|
| **Shared `G...` or `C...` with manual matching** | Optional | Fragile / manual | Low setup, high reconciliation error rate |
| **Separate contract per invoice** | Yes | Distinct contract ID | Operational overhead and fragmented balances for N invoices |
| **Classic muxed accounts (`M...`, CAP-67)** | No (`G...` classic account) | `u64` ID on classic payments | Great for classic Stellar accounts; does not give Soroban programmable vault custody |
| **Request Finance** (external SaaS) | Multi-chain / EVM focus | Payment reference tracking | Broad enterprise accounting suite; SaaS workflow rather than Stellar-native Protocol 30 vault |
| **Coinbase Business / Commerce** (external gateway) | Custodial | Gateway deposit addresses | Turnkey fiat off-ramps; custodial custody and gateway terms/fees |
| **ORBITCOLLECT (`W...`, CAP-84)** | Yes (`OrbitCollectVault` `C...`) | `u64` `to_muxed_id` in SAC event | Self-custodial Soroban vault + automated off-chain reconciliation; requires an event indexer (no recipient callback) |

**Primary References:**
- Stellar CAP-84 (Muxed Contract Addresses / Protocol 30): https://github.com/stellar/stellar-protocol/blob/master/core/cap-0084.md
- Stellar Muxed Accounts & Assets Documentation: https://developers.stellar.org/
- Request Finance: https://www.requestfinance.com/
- Coinbase Business / Commerce: https://www.coinbase.com/

## 5. Business Model & Adoption Assumptions *(Hypotheses — Not Validated)*

- **Hypothesis 1 (Self-Hosted OSS → Managed SaaS):** Merchants and payment platforms adopt the open-source self-custodial vault & indexer first, and may pay a flat SaaS subscription (not custody fees) for managed RPC archiving, high-availability indexing, webhooks, and ERP exports.
- **Hypothesis 2 (Multi-Tenant Factory Evolution):** Adding an on-chain vault factory could let platforms onboard multiple merchants without running separate deployments.
- **No validated revenue, customer count, or partnership claims are made for this hackathon MVP.**

## 6. Current Limitations & Production Requirements

- Single-merchant MVP (one `OrbitCollectVault` per deployment)
- Public Soroban RPC retains raw events for ~7 days (120,960 ledgers); production operators need an archive/indexer provider for long-term backfill
- No built-in fiat off-ramp, tax invoicing, or automated refund workflow yet
- External smart-contract security audit required before Mainnet custody
