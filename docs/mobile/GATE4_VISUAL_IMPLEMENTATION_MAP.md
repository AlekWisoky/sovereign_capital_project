# Gate 4 — Visual implementation reconciliation and field map

**Implementation branch:** `feat/gate4-mobile-visual-system`  
**Runtime base:** Gate 4 runtime tranche head `f358a3d940039b9d3ce7863ecdaf7bd69d3ccdab`  
**Design inputs:** `docs/mobile/GATE4_XDV_VICX_VISUAL_SYSTEM.md` and the Ideavo artifacts `docs/design/COMMAND_CENTER_VISUAL_SYSTEM.md` / `docs/design/prototype/command-center.html`.

## 1. Reconciliation decisions

| Concern | Gate 4 proposal | Ideavo system | Implementation decision |
|---|---|---|---|
| Primary tab order | Proposes Home → Opportunities → Capital → OMAR → Risk → Activity based on a referenced Master Prompt | Preserves shipped Home → Capital → Opportunities → OMAR → Risk → Activity | Preserve the shipped order. The referenced Master Prompt is not present as a project file, and no separate IA reorder approval was provided. Route names, ownership and providers remain unchanged. |
| Palette | Retain the three existing theme palettes and their semantic tokens | Names the default visual direction “Graphite Ledger” and suggests slightly adjusted values/additional aliases | Keep `theme.ts` as the single source of truth and retain all three selectable palettes. Do not hardcode the Ideavo hex values or create a fourth palette in this tranche. Use the existing `neutral`, `cyan`, `violet`, `good`, `warn`, and `danger` roles. |
| Cards | Proposal notes gradients on every SurfaceCard and asks for neutral defaults | Gradients/glow only for brand or one meaningful hero | The reviewed runtime base already renders `glow="none"` as a solid neutral card and uses gradient only for explicit cyan/violet glow. Keep that contract; remove decorative glow from ordinary cards and use one deliberate hero per screen. |
| StatTile | Correct neutral tone away from cyan | Neutral gray for unknown/absent | Runtime base already maps neutral to `theme.colors.neutral`. Preserve it; never use neutral as a substitute for missing numeric data. |
| Status | Fresh/degraded/stale/unavailable separate from loading/error/recovery | Same, with explicit labels and glyphs | Shared `OperatorScreenHeader` renders canonical freshness and request state as separate fields. Missing numeric data remains `—`; freshness is never upgraded by realtime messages. |
| Brand/header | Reuse BrandHeader and TopStatusBar | Consistent x∆v / operational header | Reuse `TopStatusBar` through `OperatorScreenHeader`; no new brand asset, font package, store, provider, or API. |
| Motion | Existing RN facilities only; reduced motion is an acceptance item | Calm motion; reduced-motion behavior | No new animation dependency or motion-driven authority cue is introduced in this tranche. |

## 2. Shared primitive implementation

- `mobile/src/components/v2/OperatorPrimitives.tsx`
  - `OperatorScreenHeader`: reuses `TopStatusBar`; exposes a source/read-model label; renders canonical freshness independently from request state (`SYNCING`, `READ FAILED`, `READ COMPLETE`).
  - `StatusBadge`: text + glyph + semantic color for freshness, admission, and settlement states. Color is not the only carrier of meaning.
  - `SectionHeading`: consistent title/detail hierarchy using existing theme typography.
- `SurfaceCard` and `StatTile` remain the shared card/metric primitives. Existing theme tokens and existing spacing/radii remain authoritative.
- No new provider, state store, endpoint, polling loop, or execution/withdrawal control is introduced.

## 3. Six-screen design-to-source map

| Screen | Existing screen/component | Authoritative/read-model fields consumed | Guarded or secondary behavior preserved |
|---|---|---|---|
| Home | `HomeStack → HomeCommandScreen` | Shared `cc.snapshot`: portfolio NAV/returns/drawdown, fund summary, exposure, alerts, wealth goal, governance and mode fields; `cc.source/loading/error` describe this read | Existing guarded launch mode/family and wealth-goal operations remain behind their existing mutation guard. `LiveModeBanner` describes data mode/source, not execution authority. |
| Capital | `CapitalStack → CapitalArchitectureScreen` | Existing Command Center snapshot: allocations, exposure, capital flows; canonical read model: `capital.availableCapitalUsd`, `settledCapitalUsd`, `realizedPnlUsd`, `reinvestableProfitUsd`, `freshnessClass`, `ageMs`; `internalPrime.allocatedCapitalUsd`, `availableCapitalUsd`, `reservedCapitalUsd`, `deployedCapitalUsd`, `stateReady` | Launch, family readiness, Wallet, Ledger, Off-Ramp, Marketplace and MEV remain secondary Capital-stack routes. WalletConnect remains unavailable; withdrawal remains guarded and fail-closed. Missing canonical fields render as `—`. |
| Opportunities | `CanonicalOpportunitiesScreen` | `canonicalSnapshot.opportunities[]`: title/family/strategyFamily/routeId, expected net/gross, ROI, confidence, required capital, admitted/blocked/reasonCodes, decisionId; `alphaMarketplace.items[]` for the explicitly limited preview | Read-only. Preserve backend ordering and canonical decision IDs. No spread-ID substitution, route synthesis, order-book depth, guaranteed profit, or client admission. Decision detail navigation remains canonical. |
| OMAR | `CanonicalOmarScreen` | `omar.recommendation/action/mode/sizePreference/gasPreference/learningEligible/learningReasonCode/lastDecisionId`; `activity.decisions[]` for lineage | OMAR remains advisory, not decision/admission/execution/settlement authority. Learning eligibility is displayed from backend truth and is not inferred from UI state. |
| Risk | `DefensiveLayerScreen` | Existing Command Center `risk.composite/caps/breakers`; `execution.drawdown.hardStop/drawdownPct/intradayLossUsd`; existing `killSwitchReasons` and `liveFragilitySummary`; stress evaluation result from the existing stress endpoint | Existing Pause / Freeze / Reduce / Defensive controls retain `cc.setControls`, reason confirmation and audit/guard behavior. Stress evaluation is not execution. No local risk score or authority is invented. |
| Activity | `CanonicalActivityScreen` | `activity.liveTrades[]`, `activity.transactions[]`: transaction/tx/receipt/decision/execution identity, chain/provider/route/family/status, `settlementVerified`, realized P&L fields | Read-only. Realized P&L is displayed only when `settlementVerified === true`. Submitted, confirmed, receipt-observed and settlement-verified remain distinct; no client receipt polling was added. |

## 4. Deliberately unsupported visuals

The current mobile contracts do not establish reliable fields for order-book depth/liquidity ladders, guaranteed executable profit, client-side promotion/commitment, wallet signing, a canonical per-transaction receipt fetch on Activity, or realized economics before settlement verification. These are omitted or explicitly labeled unavailable; no fixture values from the HTML prototype are wired into runtime.

## 5. Authority and freshness invariants

- Backend remains sole authority for capital truth, admission, sizing, execution, receipt, settlement, governance, learning integrity, withdrawals and live authority.
- `/health`, local session flags, wallet connection, advisory WebSocket messages and UI toggles never grant live authority.
- Canonical freshness (`fresh | degraded | stale | unavailable`) is independent from request state (loading/error/recovery).
- Realtime/WebSocket data remains advisory and cannot refresh canonical freshness.
- Missing values are `—` / unavailable, never a fabricated zero.
- Realized P&L and the settlement-verified badge require the exact backend boolean `settlementVerified === true`.
- Existing mutation guards and `backendLiveAuthority: false` remain unchanged.
- No backend, API contract, wallet SDK, deployment, capital mutation, signing, live execution or settlement behavior is changed by this visual tranche.
