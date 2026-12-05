# Sovereign Capital — Final Mobile Command Center Design System

**Status:** Design specification and handoff. Not runtime code. No backend, contract, guard, authority, or navigation changes are proposed here.

**Design baseline:** `feat/mobile-gate3-capability-wallet-marketplace-mev` at `061052a1e8cf654f0913f4898d94e98951f29215`, plus the Gate 4 visual-system proposal (`docs/mobile/GATE4_XDV_VICX_VISUAL_SYSTEM.md`).

**Companion artifact:** `docs/design/prototype/command-center.html` — a self-contained, clickable design prototype. It renders labeled design fixtures only; it makes no network calls and is not wired to any provider.

---

## 0. Scope, authority and known limitation

### 0.1 What this document is
A complete visual and interaction design for the existing six-area mobile Command Center, plus its existing secondary surfaces. It standardizes the tokens and components that already exist in `mobile/src` and specifies how the screens should present canonical read-model truth.

### 0.2 Master Prompt availability
**Limitation:** the "Master Prompt" referenced by the brief is **not present as a file in this repository.** A full-tree search for it returns only entries inside `.ideavo/` (the assistant's own conversation/session cache — environment metadata, not a project document). I did not read it and did not invent its contents. This design is grounded instead in: the source tree at the baseline SHA, `docs/mobile/SCREEN_CAPABILITY_MATRIX.md`, `docs/MOBILE_BACKEND_CONTRACT_GATE.md`, `mobile/src/domain/canonical.ts`, and `mobile/src/commandCenter/types.ts`.

### 0.3 Authority model (non-negotiable, from existing source)
Mobile is a **read-model consumer and guarded-command presenter**. The backend is the sole authority for capital truth, admission, governance, adaptive sizing, execution, dispatch, receipt, settlement, withdrawals, OMAR learning integrity, and launch/live-authority. This design:
- does not infer live authorization from `/health`, local session state, wallet connection, a WebSocket connection, or a toggle;
- labels the local session confirmation as **local-only**;
- presents WalletConnect as **fail-closed / unavailable**;
- never collapses transaction lifecycle stages into a generic "SUCCESS".

---

## 1. Design principles

1. **Truth over decoration.** Every visual state maps to a canonical field. Missing data renders as `—` / `UNAVAILABLE`, never as zero.
2. **One decision per screen.** Each area answers one operator question, then defers detail.
3. **Hierarchy is earned.** Only one hero surface per screen; ordinary cards are quiet. Glow and gradient are reserved for brand, live-focus, and genuine attention.
4. **State is never color-only.** Every status pairs color with a label and a glyph or reason code.
5. **Calm motion.** Motion explains change; it never manufactures urgency.
6. **Thumb-first.** Primary actions and navigation live in the lower third; detail expands rather than crowds.

---

## 2. Visual design system

### 2.1 Color — "Graphite Ledger" (derived from existing `cyan_ledger`)

The app already ships three palettes (`cyan_ledger`, `violet_pulse`, `matrix_emerald`). This design **refines `cyan_ledger` into the canonical Command Center palette** and keeps the other two selectable and semantically intact. Tokens map to `mobile/src/utils/theme.ts`.

| Token | Value | Role |
|---|---|---|
| `bg0` | `#060910` | App canvas (deep graphite-midnight) |
| `bg1` | `#0A0F1A` | Navigation / header surfaces |
| `surface0` | `#0D1526` | Standard card |
| `surface1` | `#0B1220` | Recessed / inset rows |
| `surface2` | `#111C33` | Raised / selected |
| `border` | `#1C2740` | Quiet boundary |
| `hairline` | `#162034` | Intra-card dividers |
| `text` | `#EAF2FF` | Primary text |
| `textMuted` | `#A2B1CC` | Secondary text |
| `textFaint` | `#6F7F9F` | Metadata / mono |
| `cyan` | `#22D3EE` | Active / focused / current (information) |
| `electric` | `#3B82F6` | Links, route flow, secondary data emphasis |
| `violet` | `#A78BFA` | Intelligence, OMAR, analysis, secondary emphasis |
| `good` | `#34D399` | Explicitly confirmed positive state |
| `warn` | `#FBBF24` | Degraded / stale / attention |
| `danger` | `#FB7185` | Failure / block / breach |
| `neutral` | `#64748B` | Unknown / not supplied / N/A |

**Color rules**
- Cyan = current/focused, **not** profit or safety.
- Electric blue = route/data emphasis and links, **not** approval.
- Violet = intelligence/strategy/OMAR, **not** execution permission.
- Green only when the backend/canonical model explicitly confirms a positive state.
- Amber = degraded/stale/pending review.
- Rose = explicit failure/block/breach.
- Neutral gray = unknown/absent. Never a fake zero.
- **Gradient** (`cyan → violet`) is reserved for the `x∆v` brand chip and a single hero surface per screen. Not on data cards.
- **Glow** only for live-focus or a genuine attention state.

### 2.2 Typography

Reuse `theme.typography`; no new font package. System sans for prose, system mono for machine values.

| Token | Size / weight | Use |
|---|---:|---|
| `title` | 22 / 900 | Screen title |
| `h1` | 18 / 900 | Card headline |
| `h2` | 16 / 800 | Subsection |
| `body` | 14 / 500 | Explanatory text |
| `mono` | 12 / 600 | Hashes, IDs, timestamps, amounts, status, reason codes |
| tab label | 11 / 800 | Bottom navigation |
| `display` (new) | 28–34 / 900, tabular | Single hero number per screen |

Rules: all monetary values and machine identities use **tabular monospace** so digits align; units and precision always shown; never shrink explanatory text to fit density — move secondary evidence lower.

### 2.3 Spacing, radii, elevation

- Spacing scale: `6, 10, 14, 18, 24` (existing).
- Radii: `10 (sm), 14 (md), 18 (lg), 999 (pill)`. Cards use `md`; hero uses `lg`; chips use `pill`.
- Elevation: one soft shadow token (`shadow.soft`). Depth is expressed by **surface step + border**, not stacked shadows.
- Page padding: `18` horizontal via `pageContentContainerStyle`; bottom padding reserves the tab bar plus a `24` gutter.

### 2.4 Iconography

- **Primary marks:** short 2-letter glyphs already used in `MainTabs` (`HM, CP, OP, AI, RK, AC`). Keep them; they are compact and legible at tab size.
- **Status glyphs:** geometric, monochrome, text-adjacent — `●` fresh, `◐` degraded, `○` stale, `⊘` unavailable, `▲` warn, `■` block, `✓` confirmed, `⏳` pending. Rendered at `textFaint`/semantic color, never oversized.
- No decorative illustrations inside data cards.

### 2.5 Status tokens (single source of truth)

Data freshness and request/loading state are **separate axes**. Never merge them.

| State | Label | Color | Glyph | Behavior |
|---|---|---|---|---|
| Fresh | `FRESH · <observed>` | cyan | ● | Authoritative observation time shown |
| Degraded | `DEGRADED · <reason>` | warn | ◐ | Keep last authoritative value; mark age |
| Stale | `STALE · <observed>` | warn | ○ | Never present as live |
| Unavailable | `UNAVAILABLE · <reason>` | neutral (danger if confirmed failure) | ⊘ | Never zero-fill |
| Loading | `SYNCING…` | textFaint | ⋯ | Shimmer on skeleton, not on data |
| Error | `READ FAILED · <code>` | danger | ▲ | Keep last-known-good, mark it |
| Recovery | `RECOVERING · <step>` | electric | ↻ | Show recovery path from provider |
| Blocked | `BLOCKED · <reasonCode>` | danger | ■ | Action disabled, reason visible |
| Pending | `PENDING` | warn | ⏳ | Not settled |
| Confirmed | `CONFIRMED` | cyan | ✓ | On-chain confirmation, not settlement |
| Settlement verified | `SETTLEMENT VERIFIED` | good | ✓✓ | Only from canonical `settlementVerified === true` |

Realtime/WebSocket messages are **advisory** and never refresh canonical freshness. "LIVE DATA" describes the feed; it must never be read as live execution authority.

### 2.6 Motion rules

- Durations: `120–160ms` for state fades; `180–220ms` for panel transitions; `≤ 400ms` for route-flow draw.
- Easing: `cubic-bezier(0.2, 0.7, 0.2, 1)`.
- Allowed: status cross-fade, route-flow trace, chart value tween, opportunity arrival highlight, expandable-detail height reveal.
- Forbidden: constant pulse, flashing prices, particle fields, casino-style motion, animated glow that implies execution.
- **Reduced motion:** honor `prefers-reduced-motion`; the prototype exposes a toggle. Every state must be fully readable with motion off.

---

## 3. Navigation & information architecture

### 3.1 Existing six primary routes (preserved exactly)
From `mobile/src/navigation/MainTabs.tsx`:

| # | Route | Component | Glyph |
|---|---|---|---|
| 1 | Home | `HomeStack` → `HomeCommandScreen` | HM |
| 2 | Capital | `CapitalStack` | CP |
| 3 | Opportunities | `CanonicalOpportunitiesScreen` | OP |
| 4 | OMAR | `CanonicalOmarScreen` | AI |
| 5 | Risk | `DefensiveLayerScreen` | RK |
| 6 | Activity | `CanonicalActivityScreen` | AC |

> **Note on ordering:** the brief lists Home, Opportunities, Capital, OMAR, Risk, Activity. The shipped order is Home, **Capital, Opportunities**, OMAR, Risk, Activity. This design **preserves the shipped order** and does not reorder navigation without explicit approval (reordering is an IA change, not a visual one). If a reorder is desired, it is a one-line `MainTabs` change to be approved separately.

### 3.2 Secondary surfaces (unchanged ownership)
Within **Capital** (`CapitalStack`): Alpha Marketplace, MEV Intelligence, Off-Ramp, Wallet, Ledger, Launch Setup/Dashboard, Family Readiness, Capital Architecture. Marketplace and MEV remain **secondary**, not tabs.

Within **Home** (`HomeStack`): legacy Dash, Tracker (retained, flagged as integration debt).

### 3.3 Bottom navigation
- Fixed 6-slot bar, `bg1`, top hairline `border`, height `66` (mobile) / `58` (web).
- Active: cyan glyph + label; inactive: `textFaint`.
- Touch target ≥ 44pt; safe-area inset respected.

---

## 4. Screen specifications

Each spec: **question answered → hierarchy → key components → states**. All values shown are drawn from existing fields (see §9).

### 4.1 Home — Command Center
**Question:** "Is the system healthy, and what needs my attention right now?"

Hierarchy:
1. `TopStatusBar` — title `x∆v · Capital Command`, right tag = `Mode <mode> · NAV $<nav>`, live badge only for backend feed.
2. **Live-mode banner** — "LIVE DATA (canonical polling)" vs "DEMO". Explicit sub-label: *this is data freshness, not execution authority.*
3. **Executive stat row** — NAV (`portfolio.navUsd`), 24h (`pct24h`), 7d (`pct7d`), Drawdown (`drawdownPct`).
4. **Capital overview** — available / settled / realized / reinvestable (`capital.*`), plus Prime allocated/reserved/deployed (`internalPrime.*`).
5. **Discovery summary** — `opportunities.length`, admitted count, blocked count.
6. **Execution & settlement** — pending / submitted / confirmed / settlement-verified counts from `activity`.
7. **Risk posture** — composite meter (`risk.composite`), hard-stop state (`execution.drawdown.hardStop`), kill-switch reasons.
8. **Wealth goal** — progress ring/bar (`wealthGoal.progressPct`), pacing, next target.
9. **Recent system events** — `alerts[]` with severity tone.
10. **Local session footnote** — "LOCAL SESSION — not backend authority."

States: loading skeleton; error retains last-known-good with `READ FAILED`; unavailable shows `—` and reason; degraded banner from `rpcDegraded`/`fundSummary` recovery lines.

### 4.2 Opportunities — Arbitrage Discovery
**Question:** "Which opportunities are real, admissible, and what do they actually net?"

Hierarchy:
1. Freshness strip (`canonicalFreshness` + count).
2. **Ranked list** of opportunity cards, sorted by `expectedNetProfitUsd` desc where present:
   - title / family / routeId;
   - expected net (`expectedNetProfitUsd`), ROI (`expectedRoiPct`), confidence (`confidence`), required capital (`requiredCapitalUsd`);
   - admission chip: `ADMITTED` / `AWAITING CANONICAL ADMISSION` / `BLOCKED · reasonCodes`;
   - tap → **Opportunity detail**.
3. **Marketplace preview** — explicitly labeled "Preview — not the full Marketplace surface", showing up to 5 candidate items.

Rules: expected profit visually separated from realized; a detected spread is never "guaranteed profit"; no invented order-book/liquidity data (contract has none).

**Opportunity detail (§6)** opens full-screen.

### 4.3 Capital — Capital Operations
**Question:** "Where is capital, what's restricted, and what is safe to do?"

Hierarchy:
1. **Capital truth** — available / settled / realized / reinvestable, with `capital.freshnessClass` + `backendFreshnessClass`.
2. **Internal Prime** — allocated / available / reserved / deployed, `stateReady`.
3. **Family & strategy readiness** — per-family readiness from launch read models (read-only).
4. **Treasury & ledger context** — `ledgerLastTsMs`, `ageMs`.
5. **Wallet status** — `WALLETCONNECT UNAVAILABLE` (fail-closed), explicit "connection ≠ withdrawal authority".
6. **Off-ramp & withdrawal prep** — `WITHDRAWAL GATE · BLOCKED · live_authority_disabled`; prepared-tx binding described, execute disabled.
7. **Secondary entries** — Alpha Marketplace, MEV Intelligence cards (navigate to secondary panels).

### 4.4 OMAR — Intelligence & Learning
**Question:** "What is OMAR recommending, why, and is the learning trustworthy?"

Hierarchy:
1. **Current recommendation** (violet hero) — `omar.recommendation`/`action`, mode, size preference, gas preference.
2. **Rationale & evidence** — decision context from `activity.decisions[]` (action, family, expected net, confidence).
3. **Learning gate** — `learningEligible`, `learningReasonCode`, `lastDecisionId`; "learning is downstream of verified settlement".
4. **Decision lineage** — recent decisions with lifecycle stage chips.
5. Footnote: "OMAR is not the canonical decision or settlement authority."

### 4.5 Risk — Defensive Control Center
**Question:** "What is the risk posture and which protections are active?"

Hierarchy:
1. **Composite risk meter** (`risk.composite`) with thresholds 40/70.
2. **Caps** — daily loss, max exposure, sandbox cap, probation cap (`risk.caps.*`).
3. **Breakers** — drawdown / gas / drift ON/off (`risk.breakers.*`).
4. **Hard stop & suppression** — `execution.drawdown.hardStop`, drawdown %, intraday loss, kill-switch reasons, fragility summary.
5. **Family concentration / blocked families** — `risk.activeFamilies`, `risk.blockedFamilies`.
6. **Guarded controls** — the existing Pause / Freeze / Reduce / Defensive actions, each requiring a reason and audit-logged. Design presents them as **backend-authority actions**, never local shortcuts; confirm dialog requires reason.

States: informational warn vs degraded vs blocked vs confirmed are visually distinct (see §2.5).

### 4.6 Activity — Audit & Money-Loop History
**Question:** "What happened, in what order, and what is actually settled?"

Hierarchy:
1. Freshness strip (`canonicalFreshness`, live/pending count).
2. **Lifecycle legend** (horizontal, scrollable): Detected → Decision/Admission → Simulation → Preflight → Submitted → Pending receipt → Mined ✓/✗ → Ledger recorded → Reconciliation → Settlement verified → OMAR learning.
3. **Live / pending trades** — `activity.liveTrades[]`, state chips (`pending/submitted/confirmed/failed/settled`).
4. **Transaction timeline** — `activity.transactions[]`, each row a vertical timeline node with stage chip, identity (txHash/receiptId/executionId/decisionId), provider/chain, and realized net **only** when `settlementVerified === true`.
5. Footnote: "A transaction hash is not settlement proof."

---

## 5. Secondary surfaces

### 5.1 Alpha Marketplace (read-only)
- Identity: `strategyId` and `submissionId` shown as **separate** mono fields (strategy ≠ decision identity).
- Governance: family / stage / contributor / reviewState / governanceStatus.
- Canonical sleeve projection: status, prime committed, verified vs settled counts, expected vs realized net, expectation error.
- Empty / unavailable states explicit; missing economics = `—`.
- No review/promotion/retirement/commitment actions.

### 5.2 MEV Intelligence (read-only, defensive)
- MEV monitor: enabled/mode/websocket/pending count; own `ok/status/reasonCode`.
- Defensive risk indicators: sandwich risk P50/P90, high-risk ratio, observed time.
- Blockspace conditions: enabled/mode/lane/competition pressure.
- Pending mempool sample: bounded observations, explicitly "not a transaction queue".
- Simulation evidence: rows only when a canonical MEV-family opportunity carries a `simulationId`.
- Execution & settlement: settlement-verified badge only from `settlementVerified === true`; realized net only then.
- No start/stop/send/broadcast controls.

### 5.3 Wallet & Off-Ramp (fail-closed)
- WalletConnect status: `UNAVAILABLE` — "Configure an approved SDK and project ID; not enabled in this build."
- Withdrawal gate: `BLOCKED · live_authority_disabled` (from `guardMutation("withdrawal", …)` with `backendLiveAuthority: false`).
- Off-ramp: shows backend-prepared transaction fields (chain, sender, destination, status) as separate evidence; execute disabled with reason.
- Banner: "Wallet connection and transaction preparation do not grant withdrawal authority."

---

## 6. Opportunity detail & route inspection

Full-screen detail:
1. **Header** — title, family, freshness.
2. **Route visualization** — vertical flow of `route.legs[]`: `venue/pool · tokenIn → tokenOut · amountIn · quotedAmountOut · minOut · fee`. Animated trace (respects reduced motion); no fabricated hops.
3. **Economics breakdown** — expected gross (`expectedGrossProfitUsd`), gas (`simulationEvidence.economics.gasCostUsd`), borrow (`borrowCostUsd`), expected net (`expectedNetProfitUsd`), ROI (`expectedRoiPct`). Bars are proportional to real fields only.
4. **Simulation evidence** — `simulationId`, deterministic, forkBlock, reverted, scenario results.
5. **Admission** — `admitted` / `blocked` + `reasonCodes`, decision identity link.
6. **Realized** — shown only if a canonical settlement record exists for this decision; otherwise "No settlement-verified outcome."

---

## 7. State coverage matrix

| Screen | Loading | Empty | Degraded | Stale | Unavailable | Error | Recovery |
|---|---|---|---|---|---|---|---|
| Home | skeleton tiles | "No alerts" / zero lists | rpcDegraded banner | freshness chip | `—` + reason | last-good + `READ FAILED` | recovery lines |
| Capital | skeleton | "No sleeves" | capital freshnessClass | age shown | `—` | last-good | recovery status |
| Opportunities | skeleton | "No current opportunities" | freshness chip | chip | reason | last-good | — |
| OMAR | skeleton | "No recommendation" | chip | chip | reason | last-good | — |
| Risk | skeleton | "No suppressions" | breaker warn | chip | reason | last-good | — |
| Activity | skeleton | "No transactions" | chip | chip | reason | last-good | — |
| Marketplace | skeleton | "No submissions" | own ok/status | chip | `DATA UNAVAILABLE · reason` | — | — |
| MEV | skeleton | "No pending sample" | own ok/status | chip | `DATA UNAVAILABLE · reason` | — | — |

---

## 8. Mobile ergonomics & accessibility

- One-handed: primary actions and tab bar in the lower third; hero numbers upper-third but non-interactive.
- Touch targets ≥ 44pt; tab bar 66pt tall.
- Contrast ≥ 4.5:1 for body, ≥ 3:1 for large text and glyphs; verify `textFaint` on `surface0`.
- Support platform font scaling; no fixed-height text containers that clip.
- Screen-reader order = visual order; route diagram has a linear text fallback.
- Reduced-motion honored; states readable without animation.
- Responsive: single column ≤ 380pt; two-column metric groups on ≥ 600pt (tablet/web); max content width 1440 on web.

---

## 9. Component inventory & screen-to-component mapping

All components already exist unless marked *(proposed)*.

| Existing component | Path | Used by |
|---|---|---|
| `TopStatusBar` | `components/cc/TopStatusBar.tsx` | Home, Risk, Marketplace, MEV |
| `BrandHeader` | `components/v2/BrandHeader.tsx` | (brand lockup) |
| `SurfaceCard` | `components/v2/SurfaceCard.tsx` | all screens |
| `StatTile` | `components/v2/StatTile.tsx` | Home, Capital |
| `SegmentedTabs` | `components/v2/SegmentedTabs.tsx` | Home, Capital |
| `CompactTable` | `components/v2/CompactTable.tsx` | Activity, Ledger |
| `RouteGraph` | `components/v2/RouteGraph.tsx` | Opportunity detail |
| `AreaChart`, `DonutChart`, `Histogram`, `Sparkline`, `RadialGauge`, `FlowLaneChart`, `HeatMatrixChart`, `HorizontalBarChart`, `StackedBarChart` | `components/v2/charts/*` | Home, Risk, Capital |
| `SystemStateBadge` | `components/cc/SystemStateBadge.tsx` | Home |
| `ExposureBar` | `components/cc/ExposureBar.tsx` | Home |
| `LiveModeBanner` | `components/cc/LiveModeBanner.tsx` | Home |
| `ConfirmReasonDialog` | `components/cc/ConfirmReasonDialog.tsx` | Risk, Off-Ramp |
| `ControlCenterSheet` | `components/cc/ControlCenterSheet.tsx` | global |
| MEV sections | `components/mev/*` | MEV |
| *(proposed)* `StatusChip` | `components/v2/StatusChip.tsx` | all screens |
| *(proposed)* `FreshnessStrip` | `components/v2/FreshnessStrip.tsx` | all canonical screens |
| *(proposed)* `TimelineNode` | `components/v2/TimelineNode.tsx` | Activity |
| *(proposed)* `AuthorityNote` | `components/v2/AuthorityNote.tsx` | Home, Capital, Wallet |

Proposed components are **variants/compositions of existing primitives**, not a second design system. Add only when ≥ 2 screens need the same behavior (consistent with the Gate 4 doc).

---

## 10. Handoff — displayed value → existing backend field

| Displayed element | Source field (existing) |
|---|---|
| NAV | `commandCenter.snapshot.portfolio.navUsd` |
| 24h / 7d | `portfolio.pct24h` / `portfolio.pct7d` |
| Drawdown | `portfolio.drawdownPct` |
| Available / settled / realized / reinvestable capital | `canonical.capital.availableCapitalUsd / settledCapitalUsd / realizedPnlUsd / reinvestableProfitUsd` |
| Prime allocated / reserved / deployed | `canonical.internalPrime.allocatedCapitalUsd / reservedCapitalUsd / deployedCapitalUsd` |
| Capital freshness | `capital.freshnessClass`, `capital.backendFreshnessClass`, `ageMs` |
| Opportunity expected net / ROI / confidence / capital | `opportunity.expectedNetProfitUsd / expectedRoiPct / confidence / requiredCapitalUsd` |
| Opportunity admission / block | `opportunity.admitted / blocked / reasonCodes` |
| Route legs | `opportunity.route.legs[]` (`dex/venue/pool/tokenIn/tokenOut/amountIn/quotedAmountOut/minOut/fee`) |
| Simulation evidence | `opportunity.simulationEvidence.*` |
| Risk composite | `commandCenter.snapshot.risk.composite` |
| Risk caps | `risk.caps.maxDailyLossPct / maxExposurePct / sandboxCapPct / probationCapPct` |
| Breakers | `risk.breakers.drawdownBreaker / gasAnomalyBreaker / driftBreaker` |
| Hard stop | `execution.drawdown.hardStop`, `drawdownPct`, `intradayLossUsd`, `hardStop.reason_codes` |
| OMAR recommendation | `canonical.omar.recommendation / action / mode / sizePreference / gasPreference` |
| OMAR learning | `omar.learningEligible / learningReasonCode / lastDecisionId` |
| Decision lineage | `canonical.activity.decisions[]` |
| Transactions | `canonical.activity.transactions[]` |
| Live trades | `canonical.activity.liveTrades[]` |
| Settlement verified | `transaction.settlementVerified` (boolean) |
| Realized net | `transaction.realizedNetProfitUsd` / `signedPnlUsd` |
| Marketplace identity | `item.strategyId`, `item.submissionId` |
| Marketplace sleeve | `item` + `snapshot.sleeveProjection.sleeves[strategyId]` |
| MEV telemetry | `canonical.mev.*`, `canonical.blockspace.*` |
| Withdrawal gate | `guardMutation("withdrawal", {backendLiveAuthority:false}).reasonCode` |

Values with **no** backing field (must not be invented): order-book depth, live liquidity, guaranteed profit, client-side promotion/capital authority, wallet signing status while fail-closed.

---

## 11. Consistency review & requirements not supportable by current contracts

### 11.1 Consistency findings (verified against source)
1. **Six tabs preserved** — `MainTabs.tsx` matches; Marketplace/MEV are secondary in `CapitalStack`.
2. **Palettes preserved** — all three theme names retained; values unchanged.
3. **Freshness enum** — exactly `fresh|stale|degraded|unavailable` (`domain/canonical.ts:1`).
4. **Home uses a different snapshot than the other five tabs** — `HomeCommandScreen` consumes the legacy `commandCenter.snapshot` (`portfolio`, `risk`, `exposure`, `aiIntent`, `alerts`, `launch`, `fundSummary`), while Opportunities/OMAR/Risk/Activity consume `canonicalSnapshot`. The design reflects both faithfully; a future architecture pass should unify, but this is out of visual scope.
5. **Pre-existing type defect** — `CanonicalActivityScreen.tsx:54` references `theme.colors.success`, but the theme defines `good`, not `success`. This is a real source inconsistency in the current tree; it surfaces in the `typecheck:full` baseline. Design uses `good`.
6. **Withdrawal authority** — `backendLiveAuthority:false` at every site; `LIVE_AUTHORITY_MUTATIONS` includes `withdrawal`. Design shows `BLOCKED`.
7. **WalletConnect** — `WalletConnectMount` is dependency-free and fail-closed; design shows `UNAVAILABLE`.

### 11.2 Visual requirements that the current backend/read-model contract cannot support
These are **not** implemented in the design as live values; where shown, they are labeled fixtures or omitted:
- **Order-book depth / liquidity ladder** on opportunities — no such field in `Opportunity`. Omitted.
- **Guaranteed executable profit** — not a backend concept. Design shows *expected* only.
- **Client-side promotion / retirement / capital commitment** — backend-owned; no action shown.
- **Wallet signing / connection success** — WalletConnect is fail-closed; no working connect UI.
- **Per-transaction receipt polling inside canonical Activity** — Activity is a fund-summary projection; receipt polling lives in legacy Tracker. Design shows stage chips from available fields and does not claim per-tx receipt fetch.
- **Reliability / KDS panels** — contracts exist but have no mobile consumer; not shown.
- **Realized economics without settlement verification** — forbidden by contract; only shown when `settlementVerified === true`.

---

## 12. Deliverables index

1. Visual design system — §2.
2. Six-area high-fidelity specs — §4.
3. Secondary surfaces — §5.
4. Opportunity detail / route inspection — §6.
5. Capital / wallet / off-ramp states — §4.3, §5.3.
6. Risk / defensive states — §4.5.
7. Activity / settlement timeline — §4.6.
8. Loading / empty / degraded / stale / unavailable / error / recovery — §7.
9. Clickable prototype — `docs/design/prototype/command-center.html`.
10. Component inventory & mapping — §9.
11. Handoff field annotations — §10.

**Open the prototype:** serve the repo (`npx serve docs/design/prototype`) or open the HTML directly in a browser. It is design-only: no network calls, fixtures clearly labeled, reduced-motion toggle included.
