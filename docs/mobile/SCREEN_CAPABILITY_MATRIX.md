# Mobile Screen-to-Backend Capability and Safety Matrix

**Audit basis:** Gate 3 baseline above, with follow-on route/lifecycle implementation from PR #374 head
`c93cd36adf79a5a8b618726cfff075dfc069c823` and the INL read-surface tranche on
`feat/mobile-inl-omar-integration`.

**Purpose:** describe what each screen actually reads and can command today. This is an implementation inventory, not a product wish list. Endpoints below are included only where present in mobile adapters/screens and backed by the repository's backend route inventory or route implementation. The detailed route-to-adapter-to-screen ledger is maintained in [MOBILE_ENDPOINT_UI_COVERAGE.md](MOBILE_ENDPOINT_UI_COVERAGE.md).

## Authority model

The mobile client is a read-model consumer and guarded-command presenter. Backend contracts and backend authorization remain authoritative.

- Canonical polling flows through `CommandCenterProvider` and its `Reconciler`. The canonical snapshot retains the last known good value on read errors.
- WebSocket summary messages are advisory observations. They do not grant execution, capital, governance or launch authority and do not make stale canonical polling fresh.
- The primary screen surfaces should render `fresh`, `degraded`, `stale` and `unavailable` as distinct states. The aggregate canonical freshness and each auxiliary read-model's own `ok/status/reasonCode` must both be respected.
- Wallet connected is not the same as withdrawal authorized, capital authorized or live trading authorized.
- Submitted/pending transactions are not settled. Realized economics are shown only when canonical activity marks settlement verified.
- Alpha Marketplace strategy identity (`strategyId`) is not decision identity (`decisionId`). Correlation IDs are tracing context, not a substitute for either.

## Six primary areas

| Primary area | Current implementation | Canonical/read-model sources | Commands actually exposed | Gate 3 disposition |
|---|---|---|---|---|
| **Home** | `HomeStack`: `HomeCommandScreen`, legacy `DashScreen`, legacy `TrackerScreen` | Shared `CommandCenterProvider`: `/api/commandcenter/snapshot`, `/api/deploy/info`, `/api/engines/state`, `/api/fund/summary`, `/api/launch/state`, `/api/system/execution/quality`, `/api/risk/live-state`, `/api/system/services`, `/api/wealth/goal`; advisory `/ws/summary` | Home uses guarded wealth-goal and aggression-mode controls, with backend refresh after commands; legacy Dash remains separate. | Wealth goal and risk posture are backend-driven; Auto posture remains distinct from runtime `auto_trading` and live-authority gates. |
| **Capital** | `CapitalStack`: Capital Architecture, Launch Setup/Dashboard, Family Readiness, Off-Ramp, Wallet, Ledger | Shared Command Center snapshot plus launch read models and withdraw-specific read/prepare APIs | Guarded launch controls; withdraw quote/prepare; withdraw execute; external-wallet prepare/sign/reconcile; direct Wallet surface; no direct marketplace mutation in this UI. | Alpha Marketplace and MEV Intelligence added as read-only secondary surfaces in this stack. Withdrawal execution remains blocked by current live-authority context. |
| **Opportunities** | `CanonicalOpportunitiesScreen` with a virtualized React Native `FlatList`; decision detail in root navigator | Canonical `/api/spread/opportunities`, XAI decision context, route/leg and simulation evidence from the canonical opportunity projection; on-demand `GET /api/inl/explain/opportunity/{opp_id}` | Read-only route topology/leg inspection, INL advisory explanation, and navigation to exact canonical decision lifecycle. Legacy Tracker under Home separately exposes simulate and guarded trade flows. | Virtualized canonical opportunity snapshot, not a builder/relay event stream. No event-level dispatch timestamps, bundle hashes, outbid state, or full traces are claimed because the current contract does not supply them. |
| **OMAR** | `CanonicalOmarScreen` | Canonical `/api/xai/latest`; on-focus `GET /api/inl/daily_digest`; decision detail uses `/api/xai/decision/{decision_id}` | Read-only recommendation/learning evidence, backend INL digest, and canonical decision lineage. No OMAR execute command. | Digest values remain backend-reported; no estimated P&L is relabeled realized and no execution authority is introduced. |
| **Risk** | `DefensiveLayerScreen` | Command Center risk/kill-switch/execution state; canonical `/api/risk/live-state` and `/api/system/execution/quality`; stress read/evaluation via `/api/stress/evaluate` | Defensive control patches via `cc.setControls` and the existing command-center mutation guard; stress scenario evaluation is read/evaluation only. | Preserve reason codes, hard-stop state and backend authority. Never infer green status from a local toggle. |
| **Activity** | `CanonicalActivityScreen`; older Ledger and Tracker surfaces remain nested in Capital/Home; canonical decision detail opened from Opportunities | Canonical Activity is projected from `/api/fund/summary`; decision detail reads `/api/xai/decision/{decision_id}` and its allow-listed canonical settlement projection. Tracker receipt polling uses `POST /api/tx/receipt`. | Read-only lifecycle stages preserve decision, sizing, execution, receipt, outcome, settlement and learning identities; realized economics require verified settlement. | Keep pending/submitted/confirmed/settled distinct. The canonical Activity surface still lacks the full per-transaction block/gas receipt terminal. |

## Secondary/operator surfaces

| Surface | Screen / location | Backend contract | Authority and behavior |
|---|---|---|---|
| **Alpha Marketplace** | `AlphaMarketplaceScreen`, linked from Capital Architecture | `GET /api/fund/alpha-marketplace` through the existing typed adapter and canonical provider | Read-only. Displays submission identity, strategy identity, family/stage, review/governance state, expected economics, evidence fields and canonical Prime/sleeve projections. No client review, promotion, retirement, reservation or execution. No direct marketplace-to-Auto candidate ingestion is exposed today. Future strategies require canonical promotion, engine registration and independent admission; no direct marketplace-card execution. |
| **MEV Intelligence / Blockspace** | `MevIntelligenceScreen`, linked from Capital Architecture | `GET /api/mev/state`; `GET /api/blockspace/state`; plus current canonical opportunity/activity projections | Mobile is read-only and defensive. Backend tick scanning may add MEV flash-arbitrage candidates only after engine admission and deterministic simulation validation, then routes them through canonical decision/admission/execution. Pending mempool samples remain telemetry, not candidates. No mobile start/stop/send/broadcast command is added. |
| **Wallet / Off-Ramp** | Wallet under Capital; Off-Ramp under Capital | `GET /api/withdraw/config`; `GET /api/withdraw/all/state`; quote/prepare routes; external reconcile `POST /api/withdraw/external/reconcile` | Backend prepares transaction fields. Native WalletConnect provider mount is currently unavailable/fail-closed; no connected browser wallet, signing capability or burner balance is implied. It is not a second withdrawal authority. |
| **Launch / Family Readiness** | Capital stack | `GET /api/launch/state`; `GET /api/launch/family/{family}`; guarded POST routes for launch mode, enable-next, pause, revert and quarantine | Every write remains routed through existing guarded mutation adapters and explicit confirmation. |
| **Decision detail** | Root navigator, opened from Opportunities | `GET /api/xai/decision/{decision_id}` | Read-only canonical lifecycle detail. Must preserve decision, sizing, execution, receipt, outcome and settlement identities separately. |

## Endpoint and adapter inventory

### Canonical shared reads

| Method | Endpoint | Current consumer |
|---|---|---|
| GET | `/health` | Canonical system snapshot |
| GET | `/api/deploy/info` | Command Center provider / login and setup |
| GET | `/api/commandcenter/snapshot` | Home Command Center provider |
| GET | `/api/commandcenter/audit/tail` | On-demand Command Center audit tail |
| GET | `/api/commandcenter/explain` | On-demand Command Center explanation |
| GET | `/api/engines/state` | Command Center provider |
| GET | `/api/fund/summary` | Shared provider and canonical Activity/capital projection |
| GET | `/api/spread/opportunities` | Canonical Opportunities and Tracker's separate legacy opportunity read |
| GET | `/api/xai/latest` | OMAR and canonical decision context |
| GET | `/api/xai/decision/{decision_id}` | Canonical decision detail |
| GET | `/api/launch/state` | Command Center and launch surfaces |
| GET | `/api/launch/family/{family}` | Launch Setup and Family Readiness |
| GET | `/api/mev/state` | Canonical MEV read model |
| GET | `/api/blockspace/state` | Canonical Blockspace read model |
| GET | `/api/risk/live-state` | Command Center / Risk |
| GET | `/api/system/execution/quality` | Command Center / Risk |
| GET | `/api/system/services` | Command Center health |
| GET | `/api/reliability/state` | Typed adapter/contract and contract tests exist; not yet consumed by a current mobile screen/provider |
| GET | `/api/kds/state` | Typed adapter/contract and contract tests exist; not yet consumed by a current mobile screen/provider |
| GET | `/api/wealth/goal` | Home / canonical capital snapshot |

### Existing legacy or specialized reads

| Method | Endpoint | Current consumer / note |
|---|---|---|
| GET | `/api/admin/state` | Legacy Dash analytics/settings |
| GET | `/api/pnl/summary` | Legacy Dash PnL curve |
| GET | `/api/pnl/income` | Legacy Dash income |
| GET | `/api/state` | Legacy Tracker opportunity/status polling |
| GET | `/api/multichain/chains` | Store-level chain selector hydration |
| GET | `/api/multichain/state`, `/api/multichain/summary` | Multichain state adapters |
| GET | `/api/withdraw/config` | Wallet / Off-Ramp |
| GET | `/api/withdraw/all/state` | Off-Ramp all-withdrawal status |
| POST | `/api/tx/receipt` | Legacy Tracker receipt polling |
| POST | `/api/withdraw/convert/quote` | Off-Ramp quote |
| POST | `/api/withdraw/convert/prepare` | Off-Ramp backend-authored convert transaction |
| POST | `/api/withdraw/prepare` | Wallet / Off-Ramp backend-authored transaction |
| POST | `/api/withdraw/all/config`, `/api/withdraw/all/preview` | Off-Ramp all-withdrawal configuration/preview |
| POST | `/api/stress/evaluate` | Risk stress evaluation |

### Guarded commands

| Method | Endpoint / operation | Guard |
|---|---|---|
| POST | `/api/commandcenter/control` | Command Center mutation classifier and confirmation |
| POST | `/api/settings`, `/api/safety` | Assist remains non-autonomous and backend-governed; Auto and ambiguous unpause aliases require live authority |
| POST | `/api/opportunities/simulate` | Admin/control operation; simulation is not execution |
| POST | `/api/opportunities/trade` | Execution guard requires backend live authority |
| POST | `/api/launch/mode`, `/api/launch/enable-next`, `/api/launch/pause-family`, `/api/launch/revert-family`, `/api/launch/quarantine-family` | Launch-control guard and explicit operator confirmation |
| POST | `/api/multichain/select` | Chain-control guard |
| POST | `/api/withdraw/execute`, `/api/withdraw/convert/execute`, `/api/withdraw/all/execute` | Withdrawal guard; requires backend live authority |
| POST | `/api/withdraw/external/reconcile` | Used only after a backend-prepared tx is sender/chain validated and wallet returns a valid tx hash |

The Alpha Marketplace backend also has a POST route for submission/review/promotion/retirement protected by `ADMIN_WRITE`. The mobile screen intentionally does not expose it in this phase.

## WalletConnect entry point and guard

The app root includes `WalletConnectMount`, but the Gate 3 implementation intentionally defers native WalletConnect integration and fails closed:

- At the reviewed Gate 3 head `e75ea2d6c541fb2f28e25ef8b39e37c60a2b7318`, `mobile/src/components/WalletConnectMount.tsx` is dependency-free. It does not import `@walletconnect/modal-react-native` or another modal SDK, returns no native connector UI, and clears the shared provider/address/connected/open state on mount and cleanup.
- `mobile/src/walletConnect/session.ts` reports WalletConnect unavailable while no approved `openWallet` callback is registered. Connect attempts fail closed; no provider, address, or signing capability is exposed.
- This removes the missing-module/Metro import blocker. It does **not** establish native device integration, wallet signing, or end-to-end withdrawal acceptance.
- The existing backend-prepared transaction binding, sender/chain/hash validation, and backend reconciliation adapter remain in source, but cannot complete an external-wallet submission until a supported native SDK is selected, licensed/dependency-reviewed, integrated, and validated on Android and iOS.

Treat native WalletConnect integration as **deferred**, not as a current missing-package build failure. A future SDK integration requires a separate security/licensing decision and native device validation.

The old `@walletconnect/modal-react-native` repository is archived and marked deprecated. Reown's current React Native AppKit docs recommend `@reown/appkit-react-native`, but its Community License requires Reown gateway connectivity, attribution and has 500-MAU / 2,500,000-RPC commercial thresholds. Do not add either package blindly or accept license terms on behalf of the project; record the selected SDK and approval in a separate reviewed repair.

The intended external withdrawal path remains:

`backend prepare → wallet connection → sender/chain validation → wallet signature → tx hash validation → backend reconcile → canonical receipt/settlement`

That path is not currently end-to-end verifiable until D1 is resolved. The existing `MutationGuardContext` passed by Off-Ramp has `backendLiveAuthority: false`. `withdrawal` is a live-authority mutation kind, so the UI remains blocked with the guard's reason code while that context is false. Gate 3 does not change withdrawal authority, allowlists or backend signing policy.

Wallet connected is a connection fact only. It does not set `backendLiveAuthority`, and the Marketplace and MEV screens add no mutation pathway.

Source references:
- [WalletConnect modal repository (archived/deprecated)](https://github.com/WalletConnect/modal-react-native)
- [Reown React Native AppKit installation](https://docs.reown.com/appkit/react-native/core/installation)
- [Reown AppKit Community License](https://github.com/reown-com/appkit-react-native/blob/develop/LICENSE.md)

## Freshness, error and empty-state rules

- The screen consumes the provider-owned canonical snapshot; it does not create a second polling loop.
- Aggregate `canonicalFreshness` is shown by the top status bar.
- MEV and Blockspace also surface their own `ok/status/reasonCode`. An auxiliary read that returns unavailable is not shown as healthy merely because the aggregate snapshot exists.
- Empty list means the backend returned an empty list. Unavailable means the read model failed or explicitly reports unavailable. Those states are not interchangeable.
- Missing economics/evidence stay “—” / “Unavailable”; the client does not estimate values.
- The Marketplace reads only its existing projection; there are no client-side promotion or capital sleeve calculations.
- Mempool entries remain observations; only canonical activity with `settlementVerified === true` may display realized net profit.

## Known integration debt retained for the next pass

1. Legacy `DashScreen` still polls admin/PnL endpoints in its own loop and opens its own summary WebSocket.
2. Legacy `TrackerScreen` still polls `/api/state`, simulates/trades using legacy opportunity identifiers and polls `/api/tx/receipt`. It is nested under Home, while the top-level Opportunities page is the canonical read-only surface.
3. `HomeCommandScreen` and the legacy v2 Home screens coexist in `HomeStack`; capital and launch also have legacy/cc/v2 screen families.
4. `LedgerScreen` remains a legacy nested surface; the Activity tab is the canonical fund-summary ledger projection.
5. The current canonical Activity snapshot is a fund-summary projection and does not itself fetch every receipt by transaction ID. Tracker is the existing surface that calls the receipt endpoint.
6. Reliability and KDS read contracts are declared and contract-tested, but `canonicalReliabilityState()` and `canonicalKdsState()` currently have no application consumer. Wire them into Risk only after defining their screen model and independent freshness/error presentation.
7. `typecheck:full` is now a blocking CI step and passed with zero diagnostics on PR #376 exact head `40bb88e2a89a129d7b1ced81ad026e940635482e`.

These are bounded Gate 2/Gate 4 follow-up items. They are not addressed by adding separate fetch loops to the new screens. The new Alpha and MEV views intentionally reuse the shared canonical snapshot.


## Follow-on route and INL detail

- **Flash-arbitrage visualization:** the Opportunities card now renders backend-supplied route topology, continuity, leg venue, token in/out, pool, raw amount/quote/minimum output, fee, slippage reserve, and simulation evidence. Missing route fields remain unavailable; no route or profitability is synthesized.
- **Canonical lifecycle:** the decision-detail route is registered in the root navigator. It resolves the exact `decision_id` through XAI and the canonical settlement ledger, preserves lifecycle identifiers separately, and gates realized economics on canonical settlement verification.
- **INL:** OMAR reads the canonical daily digest on screen focus; Opportunities loads the explanation endpoint only on operator request. Both surfaces are advisory/read-only and reset their local projection when the selected backend origin changes.
- **Multichain:** Setup reads the canonical multichain summary on focus and exposes full per-chain snapshots only on explicit inspection. Both views are backend-origin scoped; chain selection remains separate from execution authority.
- **RFT:** Governance Rules loads a bounded deterministic episode sample on focus, retrieves a replay bundle only for the exact backend-provided `replay_event_id`, and verifies the retrieved bundle on explicit request. A failed integrity check is displayed as a mismatch, not as a successful replay.
- **Remaining endpoint consumers:** reliability/KDS still need Risk screen consumers; the capital-explanation route should be consolidated from the raw provider fallback onto its typed adapter; Activity still needs the complete per-transaction receipt terminal. See the endpoint coverage ledger for exact route/method/adapter status and the next bounded implementation gates.


### Setup, gas and execution authority

- Setup reads `GET /api/gas/presets`, writes the selected `gas_mode` through guarded `POST /api/settings`, and verifies the backend's `current_mode` before reporting synchronization. The Governance Rules `forceGasMode` remains a distinct execution-time override.
- The Setup screen no longer offers a local Auto-trading toggle. Autonomous posture is requested in Home/Command Center and remains subject to backend live-authority, capital admission, simulation and safety gates.
- Home writes wealth goals through guarded `POST /api/wealth/goal`; backend wealth-goal posture and aggression mode are consumed by backend sizing/admission. A requested goal is not a promise of returns or a command to bypass capital limits.
- The current canonical opportunity projection does not expose builder/relay bundle event data, exact transaction traces, or the requested SIM_PASS/SENT/LANDED/OUTBID/REVERTED stream states. Those require a dedicated backend event and receipt contract before the UI can truthfully display them.
