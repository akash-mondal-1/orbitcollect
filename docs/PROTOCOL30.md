# Protocol 30 (`CAP-84`) Muxed Contract Addresses in ORBITCOLLECT

Stellar **Protocol 30 (Bell)** introduced **CAP-84: Muxed Contract Addresses (`W...`)**, extending 64-bit destination multiplexing from classic accounts (`M...`) to Soroban smart contracts (`C...`).

## Binary & StrKey Format

A `W...` strkey encodes **40 raw bytes** with the `muxedContract` version byte and CRC16 checksum:

| Byte Range | Length | Contents |
|---|---:|---|
| `0..31` | 32 bytes | Underlying Soroban contract ID (`C...` decoded bytes) |
| `32..39` | 8 bytes | Big-endian unsigned 64-bit integer (`uint64` muxed ID) |

Implemented in [`packages/stellar-core/src/muxed.ts`](../packages/stellar-core/src/muxed.ts) using `@stellar/stellar-sdk` `StrKey.encodeMuxedContract` / `StrKey.decodeMuxedContract`.

## SAC `transfer` Event Structure

When a payer transfers USDC via the Stellar Asset Contract (SAC) to a `W...` address:

- **Topics:** `["transfer", from: Address, to: Address (base C...), asset?: String]`
- **Data (with muxed destination):** `Map { amount: i128, to_muxed_id: u64 }`
- **Data (without muxed destination):** `i128`

ORBITCOLLECT's parser ([`packages/stellar-core/src/events.ts`](../packages/stellar-core/src/events.ts)) handles both shapes cleanly, returning `toMuxedId: bigint | null` and exact `amountStroops: bigint`.

## Important Correctness Note

Transferring tokens to a `W...` address **does not invoke a callback function** inside `OrbitCollectVault`. On-chain settlement updates the vault's balance inside the SAC; off-chain indexing via Soroban RPC `getEvents` reads `to_muxed_id` and reconciles the invoice database.

Try it interactively at `/proof-lab`!
