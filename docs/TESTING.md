# Testing & Verification Matrix

| Suite | Command | What It Verifies |
|---|---|---|
| Soroban Contract | `npm run test:contract` | Muxed deposits into single vault, owner-only `withdraw`, non-owner auth panic, zero/negative/overbalance rejection, `transfer_ownership` |
| Stellar Core | `npm run test --workspace=packages/stellar-core` | `W...` encode/decode/bounds, exact stroop conversion, muxed & unmuxed SAC `transfer` parsing, deterministic reconciliation, `hasVaultWithdrawInvocation` (including `XdrString`) |
| DB & Reconciliation (SQLite) | `npm run test --workspace=packages/db` | Unique muxed IDs, partial→paid→overpaid idempotency, concurrent duplicate replay, unmatched events, withdrawals, single-use auth nonces, lease fencing tokens |
| DB & Reconciliation (PostgreSQL 16) | `TEST_DATABASE_URL="postgresql://..." npm run test --workspace=packages/db` | Exact same integration suite against live PostgreSQL (automated in GitHub Actions CI via `postgres:16-alpine` service container) |
| Web Typecheck | `npm run test --workspace=apps/web` | `tsc --noEmit` across all routes, components, and server libs |
| Synthetic Benchmark | `node scripts/benchmark.mjs` | Local CPU round-trip of 1,000 unique `W...` addresses & 10,000 sequential stroop reconciliations |
| Live Testnet E2E | `npm run demo:e2e` | Real Testnet USDC transfers, `PARTIAL → PAID` transitions, duplicate re-sync idempotency |
