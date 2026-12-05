# Gate 4 — x∆v / VicX Visual System Proposal

**Status:** Design specification only; no runtime source changes in this proposal.

**Design baseline:** repository `main` at `f304db1cbd376ab88f1598c46962c3e635c2df42`, with Gate 3 implementation reviewed against PR #368 exact head `061052a1e8cf654f0913f4898d94e98951f29215`. The Gate 3 secondary screens are implemented on PR #368; this document branch remains design-only and does not contain those runtime changes.

**Primary constraint:** preserve the six existing primary navigation areas and backend authority boundaries. Gate 4 standardizes the existing theme and component vocabulary; it does not introduce a new application architecture, state store, API layer or component framework.

---

## 1. Current source facts

The current code already has a useful foundation:

- `mobile/src/utils/theme.ts` defines three palettes: `cyan_ledger`, `violet_pulse`, and `matrix_emerald`.
- `getTheme()` falls back to `cyan_ledger`; `useTheme()` reads the existing store's `themeName`.
- Theme tokens already define colors, spacing, radii, typography, shadow and glow.
- Existing screen primitives include `BrandHeader`, `TopStatusBar`, `SurfaceCard`, `StatTile`, `SegmentedTabs`, charts, `CompactTable`, `RouteGraph`, and the layout helpers.
- The current `MainTabs.tsx` order is Home, Capital, Opportunities, OMAR, Risk and Activity. The Replit Master Build Command specifies the target product order as Home, Opportunities, Capital, OMAR, Risk and Activity. Gate 4 must apply that explicit reorder while preserving the same six route names and the existing bottom-tab model.
- Alpha Marketplace and MEV Intelligence are secondary Capital-stack destinations in Gate 3; they are not additional primary tabs.
- Canonical freshness is one of `fresh`, `degraded`, `stale`, or `unavailable`. Realtime messages are advisory and do not refresh authoritative freshness.

This specification uses those facts as the implementation baseline. The visual recommendations below are proposed changes, not claims about behavior already implemented.

## 2. Brand grammar

### x∆v is the mark; VicX is the system descriptor

- Keep the exact `x∆v` glyphs as the primary mark.
- Use `VicX` as a small secondary product/system descriptor, not a competing logo.
- Use the mark once in a screen's brand header. Do not repeat large logos inside each card.
- Keep the existing cyan-to-violet gradient for the brand mark/hero treatment only. Do not use it as a default card background or status color.
- Voice: precise, operational and evidence-led. Use terms such as `CANONICAL`, `RECONCILED`, `DEGRADED`, `STALE`, `BLOCKED`, and `UNAVAILABLE` only when the underlying state supports them.
- Display `VicX` operating mode only from the backend's current authoritative mode/capability response. Supported labels may include `OFF`, `ARMED`, `PAPER`, `SHADOW`, or `LIVE AUTHORIZED` only when the backend explicitly reports that exact state. Missing, stale, degraded, or unavailable authority data must never be inferred from a local toggle, connection, cached preference, or UI affordance; render the truthful unavailable/degraded state instead.

**Proposed header lockup**

`x∆v`  /  `VicX`
Screen title · short operational subtitle
Right side: data freshness and source state

No new branding asset is required for Gate 4. Standardize the existing `BrandHeader` and `TopStatusBar` presentation first.

## 3. Palette and semantic color rules

Retain all three palettes and their existing tokens. Do not silently remove user-selectable themes or repurpose semantic colors.

| Role | cyan_ledger (current default) | Usage |
|---|---|---|
| Main canvas | `#070A12` | App background |
| Raised canvas | `#0A1022` | Header/navigation surfaces |
| Card surfaces | `#0D152B`, `#0B1220`, `#0F1B33` | Surface depth |
| Border | `#1E2A45` | Quiet boundaries |
| Primary accent | `#22D3EE` | Active navigation, focus, primary data highlight |
| Secondary accent | `#A78BFA` | OMAR, strategy lineage, secondary series |
| Good | `#34D399` | Explicitly healthy/verified states only |
| Warning | `#FBBF24` | Degraded/stale/attention-needed states |
| Danger | `#FB7185` | Explicit risk/denial/error states |

The other two palettes remain supported:

- `violet_pulse`: violet-led alternative; use its own theme tokens rather than hardcoding cyan_ledger values.
- `matrix_emerald`: emerald-led alternative; do not let its green accent imply that every data state is healthy.

### Semantic rules

- Cyan means active/focused/current UI, not profit or safety.
- Violet means secondary brand/strategy/OMAR emphasis, not approval.
- Green means a positive state that the backend or authoritative model explicitly confirms.
- Amber means degraded, stale, warning or pending review.
- Rose means an explicit failure, block, risk breach or destructive consequence.
- Neutral means unknown, not supplied, or not applicable.
- **Implementation note:** the current `StatTile` maps its `neutral` tone to the cyan token. Gate 4 must correct that shared-component semantic mismatch (using the existing theme's neutral/faint surface/text treatment) before applying neutral semantics across screens.
- Never communicate state through color alone. Pair color with a label, icon or reason code.
- Never render missing numeric evidence as zero.

## 4. Typography and information hierarchy

Reuse `theme.typography`; do not introduce another typography package.

| Token | Existing size/weight | Intended use |
|---|---:|---|
| title | 22 / 900 | Screen title |
| h1 | 18 / 900 | Major card heading |
| h2 | 16 / 800 | Subsection |
| body | 14 / 500 | Explanatory content |
| mono | 12 / 600 | IDs, timestamps, hashes, amounts, route and status values |
| Tab label | 11 / 800 | Primary navigation |

Rules:

1. Human-readable headings use title/h1/h2.
2. Machine identity and financial values use the existing mono token.
3. Large values must retain units and precision context.
4. Do not shrink explanatory text to make dense screens fit. Move secondary evidence lower in the vertical hierarchy.
5. Do not use all-caps for paragraphs; reserve it for compact operational labels.

## 5. Layout and component language

### Existing tokens

Keep the current spacing scale (6, 10, 14, 18, 24) and radii (10, 14, 18, pill). Use the current screen layout helpers for safe-area and page padding.

### Existing components to standardize

| Existing component | Gate 4 treatment |
|---|---|
| `BrandHeader` | One consistent x∆v/VicX lockup, title, subtitle and optional right-side status |
| `TopStatusBar` | Same header rhythm for Command Center / canonical screens; status must not imply execution |
| `SurfaceCard` | Standard card padding, border, radius and surface depth; glow reserved for a meaningful highlighted state |
| `StatTile` | Consistent label/value/hint hierarchy; no guessed or locally synthesized values |
| `SegmentedTabs` | Shared active/inactive treatment and accessible selected state |
| `CompactTable` / `RouteGraph` | Preserve route and ledger identity; allow vertical fallback on narrow displays |
| Layout helpers | Continue using the existing page shell/content-container utilities |

Do not create a second design-system package or duplicate component tree. Add variants to an existing component only when at least two real screens need the same behavior. Keep screen-specific composition in the screen.

### Surface treatment

- Default cards use a quiet surface and clear border.
- **Implementation note:** the current `SurfaceCard` applies a `LinearGradient` to every card. Gate 4 therefore requires a targeted `SurfaceCard` variant/default change to reserve gradients for brand/hero/highlighted states; this is a real shared-component modification, not usage-only standardization.
- Reserve linear gradients for brand/hero surfaces; avoid putting a gradient behind every data card.
- Use glow only for a meaningful focus/live/attention state, not as decoration.
- Use dividers for related sections inside a card instead of nested cards inside cards.
- Keep one primary action per visual section. Secondary actions should not resemble primary actions.
- Disabled actions show the existing guard reason; they must not look clickable.

## 6. Data status and authority language

This section is a critical part of the design system, not cosmetic styling.

| Canonical state | Proposed display | Color role | Required behavior |
|---|---|---|---|
| `fresh` | FRESH / observed timestamp | Cyan | Show authoritative observation time |
| `degraded` | DEGRADED / reason code | Amber | Keep last known authoritative value, visibly mark age/degradation |
| `stale` | STALE / last observation time | Amber | Do not present stale values as live |
| `unavailable` | DATA UNAVAILABLE / reason code | Neutral or danger if a failure is confirmed | Do not fill missing values with zero |

Additional invariants:

- Keep canonical data freshness (`fresh`, `degraded`, `stale`, `unavailable`) separate from screen/request presentation states (`loading`, `error`, `recovery`). Loading/error/recovery describe the read operation or recovery workflow; they do not create, replace, or upgrade canonical freshness. Show last-known canonical data only with its original timestamp and freshness label.
- Realtime/WebSocket state is visually identified as advisory. It never refreshes canonical freshness.
- `LIVE DATA` may describe a current authoritative data feed; it must never be confused with live execution authority.
- Wallet connected, transaction prepared, transaction submitted, receipt observed, settlement verified, and withdrawal authorized are distinct labels.
- Every denied command surfaces the existing guard reason code.
- A local toggle is not proof of backend authority.
- Submitted/pending is not settled. Realized net is shown only on an authoritative row explicitly marked settlement-verified.

## 7. Six primary screen directions

The six primary destinations and route names remain unchanged; Gate 4 changes their order to match the Master Prompt: Home, Opportunities, Capital, OMAR, Risk, Activity.

| Primary area | Information hierarchy | Visual direction |
|---|---|---|
| **Home** | Canonical health/freshness → major capital/equity facts → alerts → detail links | One restrained hero summary, concise operational cards, no duplicated KPI grids |
| **Opportunities** | Candidate state → route → size → after-cost economics → evidence → canonical decision identity | Route-first cards, explicit net-after-costs, compact evidence and reason-code rows |
| **Capital** | Capital truth → available/committed/borrowed state → Prime/sleeves → lifecycle and wallet tools | Ledger-like mono values, clear available vs committed vs projected distinctions |
| **OMAR** | Recommendation → rationale → evidence → decision lineage → learning state | Violet secondary emphasis; decision trace remains readable and machine-identifiable |
| **Risk** | Hard stop/breakers → exposure and drawdown → blocked families → stress evaluation | Defensive hierarchy; danger/amber only for real states, never green-by-default |
| **Activity** | Lifecycle status → tx/receipt identity → chain/provider → realized economics → settlement evidence | Reconciliation timeline; pending, mined, confirmed and settled remain distinct |

### Primary navigation

- Keep exactly six destinations and their existing route names: Home, Opportunities, Capital, OMAR, Risk and Activity.
- Reorder the visible tabs from the current Home, Capital, Opportunities, OMAR, Risk, Activity to the Master Prompt target order Home, Opportunities, Capital, OMAR, Risk, Activity. This is a navigation presentation change only; do not rename routes or alter screen ownership/providers.
- Do not promote Marketplace or MEV to new primary tabs.
- Retain responsive tab-bar behavior and active/inactive tint semantics.

### Legacy route and local-mode consolidation (source-audit findings)

The Gate 3 capability matrix records legacy polling debt that Gate 4 must actually retire or consolidate as each surface is migrated:

- `HomeStack` still exposes `DashScreen` and `TrackerScreen` alongside `HomeCommandScreen`. `DashScreen` retains its own admin/PnL reads and summary WebSocket; `TrackerScreen` polls `/api/state` on a 2.2-second loop, opens a separate summary WebSocket, and polls `/api/tx/receipt`. These are legacy screen-owned data paths, not the canonical provider/reconciliation path.
- The canonical Opportunities tab is currently read-only, while the legacy Tracker contains simulation and guarded trade-ticket actions. Preserve those existing guarded capabilities during migration; do not simply remove the route or recreate execution in the new screen. Move its read model to the canonical provider and keep any receipt detail as a bounded, explicitly freshness-aware read.
- Legacy Tracker, Wallet and Off-Ramp surfaces display `ARMED` from local `session.armed`. The mutation context still supplies `backendLiveAuthority: false`, and the guard denies execution/withdrawal. Replace those local posture labels with the backend-reported state or a truthful unavailable/blocked label plus the existing guard reason. A local arm toggle must never be presented as VicX authorization.
- Keep the six primary destinations and route names; the visible order change specified above remains presentation-only. Consolidation must not add another provider, state store, screen-owned polling loop, or authority path.

These are verified source-level migration requirements, not claims that the current runtime has already been consolidated.

## 8. Secondary Capital-stack surfaces

These inherit the same header, card, status and typography rules; they do not get a separate design language.

### Alpha Marketplace

- Strategy ID and submission ID remain separate fields.
- Keep family, stage, contributor, review and governance state together.
- Group evidence and expected economics after identity/governance.
- Display Prime/sleeve projection with explicit availability and settlement counts.
- Do not visually imply that review, promotion, retirement or capital commitment is a client action.

### MEV Intelligence / Blockspace

- Separate defensive telemetry from canonical opportunity and activity evidence.
- Keep pending observations visually distinct from simulations and executions.
- Competition and risk metrics must carry source/freshness context.
- Settlement-verified realized economics must not be inferred from mempool observations or simulations.
- No new broadcast, signing or execution action is introduced by Gate 4.

### Wallet / Off-Ramp

- Show the prepared transaction's chain, sender, destination and status as separate evidence.
- Wallet connection is a connection fact, not withdrawal authority.
- The withdrawal guard remains the authority for every execute trigger.
- Display disabled state and reason code without visual ambiguity.

## 9. Responsive behavior

- **Phone:** one-column primary flow; cards stack; route/evidence details collapse vertically; no essential information requires horizontal scrolling.
- **Tablet:** use two-column layouts for independent metric groups; keep one-column ordering for decision and settlement evidence. This is proposed responsive work, not an existing baseline capability.
- **Web/desktop:** use available width for comparison and table columns, but preserve the same information hierarchy as mobile.
- Navigation keeps the same six destinations across platforms.
- Avoid breakpoints that change the meaning or order of financial data.
- Long hashes and addresses may wrap or truncate visually, but provide a selectable/copyable full value where the existing screen allows it.

## 10. Accessibility and motion

### Accessibility acceptance criteria

- Every actionable control has an accessible role, label and state. This is a Gate 4 implementation acceptance criterion; the current baseline has not yet established comprehensive accessibility props.
- Minimum interactive target is 44 logical points where the platform layout permits.
- Text and semantic states remain understandable without color.
- Support platform font scaling; avoid fixed-height text containers that clip enlarged text.
- Tables and route diagrams have a linear, screen-reader-friendly reading order.
- Do not use animation to indicate a financial state transition before the canonical model confirms it.

### Motion

- Use React Native's existing animation facilities only; no new animation dependency.
- State transition fades may use 120–160 ms as a design target.
- No layout-shifting movement for status updates.
- Respect reduced-motion settings. This is a Gate 4 implementation requirement; the current baseline has no established reduced-motion handling.
- No animated glow/pulse that could be mistaken for active execution.

## 11. WalletConnect — intentionally deferred and fail-closed

Gate 3 removed the unresolved `@walletconnect/modal-react-native` import. At the verified PR #368 head `061052a1e8cf654f0913f4898d94e98951f29215`:

- `WalletConnectMount.tsx` is dependency-free and initializes/cleans up the shared session with `provider: null`, an empty address, `isConnected: false`, and `open: null`; it renders no native modal.
- `session.ts` reports `available: openWallet !== null`; `connectWalletConnect()` rejects with `WalletConnect is unavailable` when no approved connector is registered.
- No `@walletconnect/modal-react-native` or `@reown/walletconnect-modal` SDK is installed or exposed by this build.
- Android and iOS Metro exports and Expo Prebuild passed in CI run #3733 on the immediately preceding source-identical Gate 3 SHA `e75ea2d6c541fb2f28e25ef8b39e37c60a2b7318`. The newer `061052a1e8cf654f0913f4898d94e98951f29215` commit changes only the screen-capability matrix documentation and is being revalidated by CI run #3736; do not attribute #3733 to that newer SHA. This is bundle/prebuild validation, not native Gradle/Xcode compilation or physical-device validation.

Therefore the current state is **WALLET CONNECT UNAVAILABLE / SDK DEFERRED**, not a missing-module build failure and not a working wallet connection. Gate 4 must present that state truthfully and must not style the entry point as connected or available. A future SDK integration is a separately scoped security/licensing decision: select a maintained SDK, review its dependency graph and license with the project owner, integrate it behind the existing session/guard boundary, then require Android/iOS native build and device validation plus independent review. Do not add a deprecated package simply to restore a button. Wallet connection must never imply withdrawal, capital, execution or live authority.

## 12. Implementation sequence and gates

**Gate 4 design-review disposition:** pending independent design review. This proposal records the source-reference corrections, the `SurfaceCard` gradient conflict, the `StatTile` neutral-tone conflict, and the fact that accessibility/reduced-motion are net-new implementation work; it does not claim approval. Runtime implementation remains gated on Gate 3 merge/closure.

1. **Freeze semantics:** confirm token roles, status copy, six-tab map, and primary/secondary destination rules.
2. **Normalize roots:** standardize the existing BrandHeader/TopStatusBar usage on the six primary areas without changing navigation or providers.
3. **Normalize surfaces:** align SurfaceCard, StatTile, Segment tabs, tables and route cards to the existing theme tokens.
4. **Normalize status:** apply the four canonical freshness states and guard reason-code treatment consistently.
5. **Migrate by surface:** Home → Opportunities → Capital → OMAR → Risk → Activity → Marketplace/MEV/Wallet.
6. **Accessibility pass:** font scaling, target sizing, screen-reader order, contrast and reduced motion.
7. **Validation:** mobile typecheck:ci, unit tests, Expo prebuild, Android/iOS Metro bundle, native Android build and iOS cloud/device build where supported.

### Non-goals

- No new state store or duplicate canonical provider.
- No backend endpoints or API response-model changes.
- No additions, removals, or renames of the six primary tabs or their route names. The visible order change to Home → Opportunities → Capital → OMAR → Risk → Activity is explicitly in scope and changes presentation only.
- No change to mutation guards, wallet authority, execution safety, settlement authority or live-trading settings.
- No invented telemetry, mock financial values or zero-filled missing data.
- No new charting or animation dependency without separate evidence and review.
- No native build claim based solely on Expo Prebuild.

## 13. Gate 4 acceptance checklist

- [ ] Existing theme tokens remain the single source of truth.
- [ ] All six primary screens use the same header/status/card language.
- [ ] Alpha Marketplace and MEV inherit the same secondary-surface patterns.
- [ ] Fresh/degraded/stale/unavailable canonical freshness is distinct from loading/error/recovery request presentation.
- [ ] VicX mode labels are rendered only from backend-authoritative state; no local inference of armed, paper, shadow, or live authorization.
- [ ] LIVE DATA is not confused with live execution authority.
- [ ] Financial values retain units, precision and after-cost/settlement semantics.
- [ ] Disabled commands show guard reason codes and stay disabled.
- [ ] Responsive layouts preserve semantic order.
- [ ] Accessibility and reduced-motion requirements pass (net-new Gate 4 implementation work; not a claimed baseline capability).
- [ ] No second component architecture, store, or polling provider has been introduced.
- [ ] WalletConnect is explicitly labeled unavailable/deferred until an approved SDK is integrated and independently verified; current Metro/Prebuild success is not native-device validation.

**Decision requested from design review:** approve the proposed visual direction and component reuse plan before implementation. This document is a design proposal; it does not authorize source changes, wallet execution, or live-trading authority.
