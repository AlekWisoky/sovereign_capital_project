# Mobile endpoint-to-UI coverage

Audit basis:
- Backend route inventory in `docs/generated/system_truth.json` on the current stacked implementation baseline.
- Mobile adapters in `mobile/src/api/client.ts`, `canonicalContracts.ts`, `canonical.ts`, `alphaMarketplace.ts`, and guarded mutation adapters.
- Current mobile screens and the six-area navigation.

This is a coverage ledger, not a claim that every listed backend capability has a complete mobile UI. The route audit baseline is PR #374 head `c93cd36adf79a5a8b618726cfff075dfc069c823`; the INL adapter and screen additions are the current tranche. The backend route inventory is authoritative; names in the original master prompt that do not exist as routes are called out explicitly.

Status meanings:
- **Integrated** — adapter and current UI consumer exist.
- **Adapter only** — mobile adapter exists, but no current screen consumes it.
- **Partial** — some data or lifecycle stages render; additional backend fields or UI detail remain.
- **Guarded command** — mutation is presented through the existing guarded command path.
- **No route** — the requested path is not present in the backend route inventory.

## Core and Command Center

| Master-prompt path | Actual backend method/path | Mobile adapter | Current UI consumer | Status |
|---|---|---|---|---|
| `/health` | GET `/health` | `health()` | Setup / connection test and backend reachability | Integrated |
| `/api/deploy/info` | GET `/api/deploy/info` | `deployInfo()` | Setup and login connection verification | Integrated |
| `/api/state` | GET `/api/state` | `fetchState()` | Legacy Tracker state surface | Integrated, legacy |
| `/api/admin/state` | GET `/api/admin/state` | `adminState()` | Dash/admin screen on entry | Integrated, specialized read |
| `/api/comma` | No such route; actual canonical read is GET `/api/commandcenter/snapshot` | `canonicalCommandCenterSnapshot()` | Shared CommandCenterProvider and Home/primary screens | Path corrected; integrated |
| `/api/commandcenter/control` | POST `/api/commandcenter/control` | `canonicalCommandCenterControl()` via `useCommandCenter.setControls()` | Home Command, Defensive Layer, Governance Rules, Control Center Sheet | Guarded command |
| `/api/commandcenter/audit/tail` | GET `/api/commandcenter/audit/tail` | `canonicalCommandCenterAuditTail()` exposed by `CommandCenterProvider.auditTail()` | No current screen consumer | Adapter/provider only |
| `/api/opportunities` | No such route; actual discovery read is GET `/api/spread/opportunities` | `canonicalSpreadOpportunities()` and canonical snapshot adapter | Opportunities screen | Path corrected; integrated |
| `/api/opportunities/simulate` | POST `/api/opportunities/simulate` | `simulateOpportunity()` | Legacy Tracker workflow | Guarded command |
| `/api/opportunities/trade` | POST `/api/opportunities/trade` | `tradeOpportunity()` | Legacy Tracker workflow | Guarded command |

## Capital, wealth, governance, risk, and launch

| Requested endpoint | Actual backend method/path | Mobile adapter | Current UI consumer | Status |
|---|---|---|---|---|
| `/api/fund/summary` | GET `/api/fund/summary` | `canonicalFundSummary()` | Shared provider, Capital | Integrated |
| `/api/system/capital/explain` | GET `/api/system/capital/explain` (provider falls back to GET `/api/commandcenter/explain`) | `CommandCenterProvider.explain()` currently uses raw `apiGet`; typed `canonicalCapitalExplain()` is unused | Governance Rules via `cc.explain()` | Integrated through legacy fallback; canonical typed-adapter consolidation remains |
| `/api/treasury/state` | GET `/api/treasury/state` | `treasuryState()` | Capital | Integrated |
| `/api/treasury/goal` | GET and POST `/api/treasury/goal` | `fetchTreasuryGoal()`, `setTreasuryGoal()` | Capital goal surface | Partial; mutation path requires guarded-flow audit |
| `/api/pnl/summary` | GET `/api/pnl/summary` | `pnlSummary()` | Capital/Dash specialized read | Integrated |
| `/api/pnl/income` | GET `/api/pnl/income` | `pnlIncome()` | Capital | Integrated |
| `/api/wealth/goal` | GET and POST `/api/wealth/goal` | `fetchWealthGoal()`, `guardedSetWealthGoal()`, canonical wealth-goal adapter | Home | Integrated read and guarded mutation; Home refreshes the authoritative snapshot after save |
| `/api/governance/state` | GET `/api/governance/state` | `governanceState()` | Risk/Governance | Integrated |
| `/api/system/execution/quality` | GET `/api/system/execution/quality` | `executionQuality()`, `canonicalExecutionQuality()` | Shared provider, Home/Risk | Integrated |
| `/api/reliability/state` | GET `/api/reliability/state` | `canonicalReliabilityState()` | No current screen consumer | Adapter only |
| `/api/kds/state` | GET `/api/kds/state` | `canonicalKdsState()` | No current screen consumer | Adapter only |
| `/api/launch/state` | GET `/api/launch/state` | `launchState()`, `canonicalLaunchState()` | Risk/Launch | Integrated |
| `/api/launch/mode` | POST `/api/launch/mode` | `setLaunchMode()`, guarded canonical adapter | Launch controls | Guarded command; POST only |
| `/api/launch/enable-next` | POST `/api/launch/enable-next` | `enableNextFamily()` | Launch controls | Guarded command |
| `/api/launch/pause-family` | POST `/api/launch/pause-family` | `pauseLaunchFamily()` | Launch controls | Guarded command |
| `/api/launch/revert-family` | POST `/api/launch/revert-family` | `revertLaunchFamily()` | Launch controls | Guarded command |
| `/api/launch/quarantine-family` | POST `/api/launch/quarantine-family` | `quarantineLaunchFamily()` | Launch controls | Guarded command |
| `/api/launch/family/{family}` | GET `/api/launch/family/{family}` | Legacy `launchFamilyDetail()` plus unused canonical `canonicalLaunchFamilyDetail()` | Family Readiness and Launch Setup | Integrated via legacy adapter; canonical projection consolidation remains |

## Opportunities, Alpha Marketplace, MEV, receipts, and intelligence

| Requested endpoint | Actual backend method/path | Mobile adapter | Current UI consumer | Status |
|---|---|---|---|---|
| `/api/blockspace/state` | GET `/api/blockspace/state` | `blockspaceState()`, `canonicalBlockspaceState()` | MEV Intelligence/shared provider | Integrated |
| `/api/mev/state` | GET `/api/mev/state` | `canonicalMevState()` | MEV Intelligence/shared provider | Integrated |
| `/api/fund/alpha-marketplace` | GET and POST `/api/fund/alpha-marketplace` | GET adapter in `alphaMarketplace.ts` | Alpha Marketplace and Opportunities preview | Integrated read; POST remains backend-governed |
| `/api/tx/receipt` | POST `/api/tx/receipt` | `txReceipt()` | Legacy Tracker receipt workflow | Partial; canonical Activity transaction/receipt terminal still needs expansion |
| `/api/xai/latest` | GET `/api/xai/latest` | `canonicalXaiLatest()` | Shared provider and OMAR | Integrated |
| `/api/xai/decision/{decision_id}` | GET `/api/xai/decision/{decision_id}` | `canonicalXaiDecision()` | Canonical decision lifecycle detail | Integrated by exact decision identity |
| `/api/inl/explain/opportunity/{opp_id}` | GET `/api/inl/explain/opportunity/{opp_id}` | `getInlOpportunityExplanation()` | Opportunities card, on demand | Added in this tranche; advisory only |
| `/api/inl/daily_digest` | GET `/api/inl/daily_digest` | `canonicalInlDailyDigest()` | OMAR, one read on screen focus | Added in this tranche; canonical contract validated |

## Multichain, wallet/off-ramp, and RPC

| Requested endpoint | Actual backend method/path | Mobile adapter | Current UI consumer | Status |
|---|---|---|---|---|
| `/api/multichain/chains` | GET `/api/multichain/chains` | `fetchChains()` | Setup/chain selector through StoreProvider | Integrated |
| `/api/multichain/select` | POST `/api/multichain/select` | `selectChain()`, guarded chain selection | Setup/chain selector | Guarded command |
| `/api/multichain/state` | GET `/api/multichain/state` | `getMultichainState()` typed adapter over `multichainState()` | Setup · on-demand per-chain snapshot inspection | Integrated read; full snapshots are deliberately not fetched on every focus |
| `/api/multichain/summary` | GET `/api/multichain/summary` | `getMultichainSummary()` validates the canonical multichain summary contract | Setup · one-shot summary on screen focus with manual refresh | Integrated read-only summary |
| `/api/withdraw/config` | GET `/api/withdraw/config` | `withdrawConfig()` | Off-Ramp | Integrated |
| `/api/withdraw/prepare` | POST `/api/withdraw/prepare` | `withdrawPrepare()` | Off-Ramp | Guarded command |
| `/api/withdraw/execute` | POST `/api/withdraw/execute` | `withdrawExecute()` | Off-Ramp | Guarded command |
| `/api/withdraw/all/state` | GET `/api/withdraw/all/state` | `withdrawAllState()` | Off-Ramp | Integrated |
| `/api/withdraw/all/config` | POST `/api/withdraw/all/config` | `withdrawAllConfig()` | Off-Ramp | Guarded configuration; POST, not GET |
| `/api/withdraw/all/preview` | POST `/api/withdraw/all/preview` | `withdrawAllPreview()` | Off-Ramp | Guarded preview |
| `/api/withdraw/all/execute` | POST `/api/withdraw/all/execute` | `withdrawAllExecute()` | Off-Ramp | Guarded command |
| `/api/withdraw/convert/quote` | POST `/api/withdraw/convert/quote` | `convertWithdrawQuote()` | Off-Ramp | Guarded quote |
| `/api/withdraw/convert/prepare` | POST `/api/withdraw/convert/prepare` | `convertWithdrawPrepare()` | Off-Ramp | Guarded command |
| `/api/withdraw/convert/execute` | POST `/api/withdraw/convert/execute` | `convertWithdrawExecute()` | Off-Ramp | Guarded command |
| `/api/gas/presets` | GET `/api/gas/presets` | `gasPresets()` | Setup · backend gas preset readback | Integrated; displayed backend value |
| `/api/settings` | POST `/api/settings` with `gas_mode` | `guardedSetSettings()` | Setup · backend gas preset | Guarded command; read-after-write verifies exact selected mode |
| `/api/system/rpc/preferences` | GET and POST `/api/system/rpc/preferences` | `rpcPreferences()`, `saveRpcPreferences()` | Setup/RPC preferences | Integrated; mutation guard audit remains |
| WalletConnect native signing (no HTTP endpoint) | No backend route; signing uses an EIP-1193 wallet provider | `walletConnect/session.ts`; provider mount currently unavailable | Off-Ramp shows unavailable; prepared transaction validation remains in `offRampExternalWallet.ts` | Deliberately fail-closed pending Reown licensing approval and Android/iOS device validation; see `WALLETCONNECT_NATIVE_SIGNING_DECISION.md` |

## Meta and research

| Requested endpoint | Actual backend method/path | Mobile adapter | Current UI consumer | Status |
|---|---|---|---|---|
| `/api/meta/candidates` | GET `/api/meta/candidates` | `metaCandidates()` | Sandbox Lab | Integrated |
| `/api/meta/apply` | POST `/api/meta/apply` | `metaApply()` | Sandbox Lab | Guarded command |
| `/api/stress/evaluate` | POST `/api/stress/evaluate` | `stressEvaluate()` | Defensive Layer/Risk | Integrated evaluation |
| `/api/rft/episodes/sample` | GET `/api/rft/episodes/sample` | `getRftEpisodeSample()` validates episode/decision/opportunity identity and bounds limit | Governance Rules · RFT Replay Inspector on focus | Integrated read-only sample |
| `/api/rft/episodes/export` | POST `/api/rft/episodes/export` | `exportRftEpisodes()` | Governance Rules export | Integrated export |
| `/api/rft/replay/bundle/{event_id}` | GET `/api/rft/replay/bundle/{event_id}` | `getRftReplayBundle()` URL-encodes and validates exact event identity | Governance Rules · on-demand episode inspection | Integrated on-demand read |
| `/api/rft/replay/verify` | POST `/api/rft/replay/verify` | `verifyRftReplayBundle()` posts the retrieved bundle and preserves failed hash/identity evidence | Governance Rules · explicit Verify Replay action | Integrated read-only verification; POST does not mutate strategy state |

## Explicit gaps and next implementation gates

1. **Reliability/KDS and launch family detail:** connect the existing typed read adapters to Risk/Launch screens; no client-side policy or recovery authority.
2. **Capital explanation and receipt terminal:** consolidate the existing raw `apiGet` explanation fallback onto the typed adapter and expand Activity with backend receipt fields, transaction hash, block/gas data when the backend actually supplies them, and settlement/learning distinctions.
4. **WalletConnect:** native signing remains deliberately unavailable. It is not a missing HTTP endpoint and must not be replaced with a client-side signer or arbitrary transaction builder. SDK licensing and native device validation are separate gates.
5. **Backend URL hardening:** the existing Setup URL is wired into the shared API/provider layer; URL validation, centralized request timeouts, and real-VPS verification remain separate production-hardening work.

No missing endpoint in this matrix is to be fabricated. If a requested screen field is not present in the actual backend response, it must render as unavailable until a real contract supplies it.


## Arbitrage and execution-surface boundaries

- **MEV / flash arbitrage:** `GET /api/mev/state` and `GET /api/blockspace/state` are consumed by the shared canonical provider. The backend tick pipeline only merges MEV flash-arbitrage candidates after engine admission and deterministic simulation validation, then sends them through the existing canonical decision/admission/execution path. Pending mempool samples remain telemetry, not executable candidates.
- **MEV controls:** backend `POST /api/mev/start` and `POST /api/mev/stop` exist, but the mobile MEV screen intentionally exposes no start/stop/broadcast command. Auto execution is governed by the backend pipeline and live-authority gate, not a mobile MEV toggle.
- **Alpha Marketplace:** mobile consumes the canonical GET read model only. Backend POST submission/review/promotion/retirement is not exposed as a mobile mutation. The marketplace contract is `internal_only`, requires evidence for promotion, and declares `canonical_lifecycle_only` execution authority. The current runtime does not expose direct marketplace-to-Auto candidate ingestion; future strategies require canonical promotion, engine registration and separate admission. Auto trading must not execute directly from a marketplace card.
- **Opportunity feed:** the mobile Opportunities surface is a virtualized FlatList over the canonical opportunity snapshot. The current read contract does not expose per-event dispatch timestamps, builder/relay bundle hashes, outbid results, exact full transaction calldata, simulation traces, or bundle inclusion analytics. Those fields and SIM_PASS/SENT/LANDED/OUTBID/REVERTED event states are not fabricated; a dedicated backend event/receipt contract is required before a real live execution stream can be claimed.
- **Wallet/network:** active-chain selection and backend RPC preferences are available in Setup. Native WalletConnect signing remains unavailable/fail-closed, so the UI must not imply a connected browser wallet, burner balance, or manual signing capability.
