# MEV / Flash-Arbitrage Operator UI — Evidence and Contract Requirements

## Current verified state

The mobile app now:
- Reads canonical spread opportunities, canonical transaction/activity projections, MEV telemetry and blockspace state through the shared Command Center provider.
- Backend MEV/flash-arbitrage path is wired through `EngineService.flash_arb_opportunities()`, which accepts only `mev_search` candidates with backend admission allowed and validated simulation evidence; `RuntimeTickScanFacade._merge_admitted_mev_opportunities()` adds those candidates to the canonical opportunity list.
- Alpha Marketplace is not a direct Auto candidate source. The optional `MetaStrategyRuntime` can reference the marketplace store, but `VICTOR_META_ALLOW_AUTO_APPLY` defaults to `0`, and no direct marketplace-store-to-`EngineService` ingestion path was found in the current runtime.
- Renders canonical opportunities in a virtualized React Native `FlatList`; route legs and simulation evidence are shown only when supplied by the backend.
- Includes `flash_arb` candidates in the MEV Intelligence family filter (the previous filter matched only names containing `mev`).
- Shows MEV/flash-arbitrage candidate, admitted, blocked and simulation-gate counts from the canonical snapshot.
- Keeps Alpha Marketplace read-only. The backend contract declares `internal_only`, requires evidence for promotion, and sets execution authority to `canonical_lifecycle_only`; the current runtime does not expose direct marketplace-to-Auto candidate ingestion.
- Does not fabricate builder, relay, outbid, calldata-trace, or per-event timestamp fields absent from current read contracts.

## Research-derived product requirements

The following external references informed the required evidence model:

- Aave V3 documents that the flash-loan premium is governance-configurable and exposes `FLASHLOAN_PREMIUM_TOTAL`; the initially documented 0.05% is not a safe hard-coded current fee. Read the active premium from the selected provider/chain at execution time: https://aave.com/docs/aave-v3/guides/flash-loans and https://aave.com/docs/aave-v3/smart-contracts/pool
- Uniswap documents pool-specific v3 fee tiers and dynamic v4 fees. The UI must show the actual fee returned for each pool, not assume a universal DEX fee: https://developers.uniswap.org/docs/get-started/concepts/fees
- Flashbots documents `eth_sendBundle` returning a `bundleHash`, `eth_callBundle` simulation against target/state blocks, and the need for a separate full RPC for nonce, gas estimation and transaction status: https://docs.flashbots.net/flashbots-auction/advanced/rpc-endpoint
- bloXroute Bundle Trace exposes bundle hash, block number, simulation outcome, builder visibility and non-inclusion / did-not-win reasons. This is the kind of evidence required before showing an OUTBID or builder-inclusion state: https://docs.bloxroute.com/bsc/submit-bundles/bsc-bundle-trace
- EigenPhi token profiles expose token address, symbol, decimals, risk/malicious-token signals, liquidity pools, latest MEV activity and profit/ROI/time analytics: https://eigenphi-1.gitbook.io/arbitrage-scan-user-guide/home/universal-search/token-profile

## Proposed canonical event contract (backend-owned)

A dedicated append-only event/read model is required before the mobile UI can truthfully present a high-frequency live execution stream. Minimum envelope:

- Identity: `event_id`, monotonic `sequence`, `chain_id`, `decision_id`, `sizing_id`, `execution_id`, `receipt_id`, `route_id`, `origin`, `observed_at_ms`.
- Opportunity: strategy family, token addresses/symbols/decimals, ordered route legs, DEX/venue, pool address, actual pool fee/tier, quoted amounts, min-out, slippage bound, quote block and freshness.
- Economics with explicit units: gross profit, DEX fees, provider-reported flash-loan premium, native gas estimate, gas converted into profit-token/USD units, builder/validator tip, L1 data fee where applicable, slippage reserve, net expected profit and minimum-profit threshold. Net must be computed by the backend canonical profitability authority; the UI must not recompute authoritative net PnL.
- Simulation: simulation ID, simulator, target block, state block, timestamp, exact transaction/calldata digest, deterministic scenario results, revert/error data, pre/post state roots and gas estimate.
- Submission: relay/builder/provider, bundle hash, submission time, target block/range, bid/tip, replacement identifier, accepted/rejected response and reason.
- Inclusion: landed block/hash, included transaction hash, builder identity if proven, competing-builder/relay result, or explicit non-inclusion evidence and reason.
- Receipt/settlement: receipt status, gas used/effective gas price, revert reason, canonical settlement verification, realized net PnL and currency/unit.

All numeric amounts must carry explicit raw integer units and normalized display units. Unknown values remain unknown; do not replace missing values with zero or infer a status from a requested mode.

## Status semantics

The requested labels are appropriate only when supported by canonical evidence:

- `SIM_PASS`: deterministic local simulation passed for the exact transaction/bundle and target state.
- `SENT`: relay accepted the submission and returned a submission/bundle identity. It does not imply builder acceptance or inclusion.
- `LANDED`: receipt proves inclusion in a block; link only to the correct chain explorer and verified analytics destination.
- `OUTBID`: relay/builder trace explicitly proves non-inclusion because a competing bid/block won. Timeout or absence of a receipt is not OUTBID.
- `REVERTED`: canonical receipt proves an on-chain revert; include receipt and decoded revert evidence where available.

These are lifecycle events, not mutually exclusive static opportunity states. Preserve the full transition history and deduplicate by `event_id`/sequence.

## Mobile presentation

- Use a virtualized `FlatList` for native mobile; web-only `@tanstack/react-virtual` is not a React Native substitute.
- Display net expected profit as the primary number, with gross, pool fees, provider premium, gas, tip, slippage and data fee as separately sourced components.
- Use tabular/monospace formatting for token quantities, prices, addresses, hashes, timestamps, gas, tips and PnL.
- Row inspector may show exact calldata only when backend provides the signed/unsigned payload or canonical calldata reference with authorization controls; show simulation trace and builder details only when the matching provider contract supplies them.
- Mobile has no hover event. Provide a touch-controlled pause/resume of stream auto-follow, retain scroll position while paused, and offer an explicit catch-up action.
- RPC primary/backup health must be sourced from endpoint-quality/health telemetry with freshness and latency. Never infer healthy status from HTTP health alone.
- Network selection, wallet connection and burner/executor balances are separate facts. Native WalletConnect is currently unavailable/fail-closed; do not render a connected-wallet or signing state.
- DEX/token disable controls require a backend settings endpoint, validated token/pool identity, reasoned audit event, config revision and authoritative readback. A local checkbox must not claim to stop scanner discovery.
- Push/audio/Telegram/Discord alerts must be triggered by canonical backend events, be user-configurable and rate-limited. Critical examples: proven on-chain revert, low executor gas balance and RPC disconnection.

## Backend gate status and mobile contract

- **I1 journal:** canonical replayable event journal and `GET /api/execution/events` are implemented. The event endpoint requires `X-Admin-Key` with the existing `ADMIN_READ` capability.
- **I2 relay evidence:** provider-accepted submissions produce `SENT` only with a valid provider submission identity. `OUTBID` is recorded only from an explicit structured builder/relay trace; missing receipts, timeouts and non-inclusion are not outbid evidence. Full provider polling and receipt-backed lifecycle producers remain open.
- **I3 calldata evidence:** `SIM_PASS` may include an opaque `artifact_ref`, `simulation_id` and calldata digest. The event payload never contains raw calldata or trace data. Fetch the exact artifact only through the admin-read route:
  `GET /api/execution/artifacts/{artifact_ref}?decision_id=...&execution_id=...&sizing_id=...&route_id=...`
  with `X-Admin-Key`. Decision and execution identities are required; supplied sizing/route identities must match. Identity mismatch or expired/pruned references return 404. Missing encryption key or unreadable key version returns 503. The separate AES-256-GCM key stays on the backend and is never stored in the mobile app.
- The stored trace is the exact executor `eth_call` request/response context. It is not an EVM opcode-level `debug_traceCall` trace; do not present it as one.
- When `artifact_ref` is absent or the endpoint returns 404/503, display trace/calldata as unavailable. Never reconstruct calldata from a route summary or treat a digest as the calldata itself.

## Remaining backend gates

1. Complete provider-specific relay/builder trace polling and receipt-backed `LANDED`/`REVERTED` event producers.
2. Exact EVM opcode-level trace support where the configured provider supports it, plus builder bid/inclusion analytics.
3. Per-chain explorer and analytics URL registry; no guessed EigenPhi deep links.
4. DEX/pool/token registry read model with token risk, decimals, pool fee and liquidity freshness.
5. Backend-governed DEX/token enable/disable controls with readback and audit.
6. RPC health/latency and executor gas balance read models.
7. Push/notification delivery service driven by canonical events.

No live trading, wallet signing, bundle submission or capital mutation is authorized by this UI specification.
