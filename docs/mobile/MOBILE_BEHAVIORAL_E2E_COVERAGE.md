# Mobile behavioral and end-to-end validation coverage

**Audit baseline:** `feat/mobile-inl-omar-integration`, stacked on PR #374.  
**Purpose:** distinguish tests that actually execute behavior from source-text assertions and native/device checks that have not been run.

## Existing automated mobile coverage

| Test file | Verified behavior | Limitation |
|---|---|---|
| `amounts.test.ts` | Amount formatting/conversion helpers | Pure functions only |
| `capital-truth-health.test.ts` | Capital-truth status and health projection | No mounted screen interaction |
| `command-utils.test.ts` | Command formatting and state helpers | Pure functions only |
| `execution-summary.test.ts` | Execution summary projection | No live backend workflow |
| `explain-summary.test.ts` | Explanation projection | No mounted screen interaction |
| `fund-utils.test.ts` | Fund/capital projection helpers | Pure functions only |
| `inl-read-models.test.ts` | INL daily-digest contract, URL construction, exact opportunity identity, unavailable response, empty identity | Adapter behavior; not the screen's focus/interaction lifecycle |
| `launch-store.test.ts` | Launch store state behavior | No native backend command |
| `launch-utils.test.ts` | Launch projection/guard helpers | Pure functions only |
| `mutation-guard.test.ts` | Guard denial/authorization predicates | No full operator workflow through a mounted screen |
| `offramp-status.test.ts` | Off-ramp status projection | No native wallet signer |
| `projection-compatibility.test.ts` | Canonical/legacy projection compatibility | No full screen rendering |
| `reconciliation.test.ts` | Authoritative-vs-advisory ordering, stale freshness, WebSocket advisory behavior, prepared-wallet transaction validation, chain/sender/hash checks, WalletConnect unavailable state | No actual native wallet session or device signing |
| `rft-multichain.test.ts` | Multichain summary contract and active-chain checks, state map validation, bounded RFT sample, episode/replay identity, replay-bundle path encoding, and verification mismatch evidence | Adapter behavior; not mounted Setup/Governance screen interactions |
| `route-lifecycle.test.ts` | Route topology/continuity, exact lifecycle identity, settlement gating, canonical projection behavior | Pure adapter/domain behavior; not UI tap-through |
| `wealth-goal-summary.test.ts` | Wealth-goal projection | Pure functions only |
| `ws-summary.test.ts` | Shared realtime summary behavior and subscription cleanup | No live VPS/WebSocket fault-injection run |
| `canonical-contracts.test.ts` | Navigation/screen source contracts and labels | Source-text assertions; not behavioral component tests |

## Verified in CI, but not equivalent to device validation

The mobile CI job runs:
- `typecheck:ci`
- mobile unit tests
- Android Metro export
- iOS Metro export
- Expo native prebuild smoke

These validate TypeScript, test behavior, JavaScript bundling, and prebuild configuration. They do **not** prove a successful native Gradle build, Xcode build, App Store/Play Store package, physical-device biometric operation, WalletConnect deep-link return, or production VPS connectivity.

## Remaining behavioral/UI gaps

1. **Mounted screen tests:** Home, Opportunities, Capital, OMAR, Risk, Activity, Setup, Off-Ramp, Launch, and Governance need component-level interaction tests. The current source-text assertions are not a substitute.
2. **Backend URL workflow:** enter/save URL → test health/deploy identity → switch backend origin → clear old provider/reconciliation state → render only new-origin data. Include timeout, 401/403, 404, 5xx, DNS/TLS, offline, and recovery cases.
3. **Multichain UI:** summary refresh, active-chain consistency, unavailable per-chain summaries, on-demand full snapshot inspection, and backend-origin isolation.
3. **Route UI:** tap two-leg, three-leg, and triangular routes; verify leg order, missing-field states, no fabricated values, and navigation to exact decision detail.
4. **Lifecycle UI:** open a decision, preserve decision/execution/receipt/outcome/sizing/opportunity/route/strategy IDs, show pending vs submitted vs included vs settled, and prove unverified settlement never renders as realized economics.
5. **INL and RFT UI:** focus refresh, same-origin last-known-good retention, backend-origin isolation, on-demand explanation/replay loading, integrity mismatch states, and no execution affordance.
6. **Realtime lifecycle:** app background/foreground, WebSocket disconnect/reconnect, provider unmount, stale authoritative polling, duplicate and out-of-order observations.
7. **Guarded commands:** operator role, unlocked state, admin key, backend reachability, backend capability, explicit confirmation, denial/error, and canonical refresh after command.
8. **Off-Ramp:** backend-prepared payload only, sender mismatch, chain mismatch, user rejection, invalid hash, reconciliation, and canonical settlement.
9. **Native WalletConnect:** unavailable by design until licensing approval and supported SDK integration; then test actual Android/iOS connect, deep links, account/chain changes, rejection, disconnect, resume, and prepared transaction signing.
10. **Accessibility:** screen-reader labels, dynamic type, contrast, 44pt touch targets, reduced motion, keyboard focus where applicable.

## Next test-engineering gate

Adopt a supported React Native component-testing harness for mounted screen behavior and a device-driven E2E harness (Maestro or Detox) for Android/iOS flows. Keep tests backend-fixture-driven and read-only by default. Use a dedicated non-production backend fixture for guarded-command denial tests; never use real capital or live authority as a test fixture.

Do not mark the full master prompt's testing requirement complete until component tests, backend integration tests, accessibility checks, native platform builds, and physical-device E2E evidence exist.
