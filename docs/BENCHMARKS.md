# Benchmarks & Structural Comparison

> **Important Distinction:** Measurements below are **synthetic local CPU benchmarks** executed on Node.js (`scripts/benchmark.mjs`). They do **not** measure Stellar Testnet network throughput, RPC round-trip latency, database I/O, or ledger finality time.

## Measured Local CPU Benchmarks (`node scripts/benchmark.mjs`)

- **Date:** 2026-12-26
- **Environment:** Node.js `v24.14.1`, `win32-x64`, `4` CPU cores
- **Methodology:** `5` consecutive runs per workload using `performance.now()`; all outputs strictly asserted (uniqueness, round-trip equality, final `PAID` status).

| Workload | Sample Size | Median | Min | Max | Local CPU Rate |
|---|---:|---:|---:|---:|---:|
| Protocol 30 `W...` encode + decode round-trip | 1,000 unique IDs | `39.36 ms` | `33.73 ms` | `91.01 ms` | `~25,405 round-trips/s` |
| Deterministic `BigInt` stroop reconciliation | 10,000 sequential installments | `3.19 ms` | `2.67 ms` | `5.27 ms` | `~3,138,929 ops/s` |

## Structural Comparison (Architecture Only)

For **N** distinct invoice identities:
- **Per-invoice contract model:** Deploying one vault contract per invoice identity requires **N** separate contract deployments and spreads settled USDC across **N** contract balances.
- **ORBITCOLLECT (Protocol 30 `W...` muxed model):** One deployed `OrbitCollectVault` (`C...`) represents **N** distinct `W...` payment addresses (up to `2^64` muxed IDs) with all settled USDC held in a single contract balance, shifting attribution into off-chain event indexing (`to_muxed_id`).

*(This structural comparison notes that not every alternative requires N separate contracts—for example, classic `M...` muxed accounts also pool onto one `G...` account.)*

## Reproduce Locally
```bash
npm run build:packages
node scripts/benchmark.mjs
```
