# Flash-Arbitrage Route and Canonical Lifecycle Integration

**Implementation branch:** `feat/mobile-route-lifecycle-detail`  
**Base dependency:** PR #372, `feat/gate4-mobile-visual-system`  
**Scope:** read-only mobile inspection and additive existing-read-model projection. No execution or capital authority is introduced.

## 1. Canonical route source

The Opportunities screen consumes the existing canonical opportunity projection sourced from `GET /api/spread/opportunities`.

The mobile normalizer maps the backend-supplied route fields at one boundary:

| Backend field | Mobile field | Display |
|---|---|---|
| `route_id` / `routeId` | `route.routeId` | Route identity |
| `legs[].venue` / `dex` | `venue` / `dex` | Venue per leg |
| `legs[].pool` | `pool` | Pool identity |
| `legs[].token_in` / `token_out` | `tokenIn` / `tokenOut` | Token path |
| `legs[].amount_in` | `amountIn` | Raw integer units |
| `legs[].quoted_amount_out` | `quotedAmountOut` | Raw integer units |
| `legs[].min_out` | `minOut` | Raw integer units |
| `legs[].fee` | `fee` | Backend value; unit not inferred |
| `legs[].slippage_reserve` | `slippageReserve` | Raw integer units |

The route inspector classifies two-leg, three-leg and triangular closed-loop topologies only from the supplied token edges. It never generates, reorders, repairs or optimizes legs. Missing token edges or discontinuous hops prevent a closed-loop label.

### Simulation evidence

Simulation evidence is read from the existing opportunity metadata and normalized through `normalizeSimulationEvidence`. The UI displays simulation identity, deterministic flag, fork block, state roots, scenario digest, reverted flag, simulation economics and scenario multipliers when present.

A simulation gate pass is not an execution permission. The UI labels simulation economics as simulated, not realized.

### Explicitly unavailable route fields

The current canonical Opportunity type does not expose a typed authoritative value for:
- executable status;
- private/public/protected routing posture;
- route conflict state;
- per-leg gas estimate or per-leg simulation result.

The UI therefore displays these fields as unavailable. It does not infer executable status from admission, simulation, a local toggle, wallet connection or a successful route render. Gas cost is shown only where supplied by simulation economics.

## 2. Canonical decision and settlement source

Decision detail uses the existing:

`GET /api/xai/decision/{decision_id}`

The response remains an XAI decision audit projection and now additively includes an allow-listed `canonical_settlement` field. The backend obtains it through the existing `canonical_settled_outcome(runtime, decision_id=...)` physical-ledger reader.

The backend lookup:
- selects only `receipt_settlement` ledger records;
- matches the exact requested `decision_id`;
- does not use correlation ID, transaction hash, opportunity ID or route ID as fallback identity;
- returns no settlement projection when there is no exact match;
- omits the raw ledger transaction object and non-required capital-authority metadata.

This avoids searching the bounded 50-row `/api/fund/summary` recent transaction tail from the mobile client, which could falsely omit older settlements.

## 3. Lifecycle field mapping

| Lifecycle stage | Authoritative source | UI behavior when absent |
|---|---|---|
| Opportunity | XAI audit `opportunity_id` | Unavailable |
| Decision | XAI audit `decision_id`, `ts`, action if supplied | Unavailable |
| Governance | Allow-listed settlement metadata `governance_allowed` | Unavailable |
| Admission | Allow-listed settlement metadata `admission_allowed`, reason codes | Unavailable |
| Sizing | Canonical settlement lineage `sizing_id` | Unavailable |
| Execution | Canonical settlement lineage `execution_id` | Unavailable |
| Receipt | Canonical settlement `receipt_id`, `tx_hash` | Unavailable |
| Settlement | Exact canonical `receipt_settlement` result, `settlement_verified` | Unavailable or unverified |
| Realized economics | Canonical settlement `realized_net_usd` only when verified | Withheld |
| Expectation error | Allow-listed canonical settlement metadata `expectation_error` only when verified | Withheld |
| OMAR learning | Allow-listed `learning_recorded` metadata | Unavailable |
| Strategy attribution | Canonical settlement lineage `strategy_id` | Unavailable |

The decision timestamp is displayed only when the XAI audit returns it. The settlement timestamp is displayed only when the physical ledger reader returns it. Other stage timestamps are not synthesized.

The following identifiers remain distinct: `opportunity_id`, `decision_id`, `sizing_id`, `execution_id`, `receipt_id`, `outcome_id`, `route_id`, and `strategy_id`. Correlation ID remains tracing context only.

## 4. Settlement display invariant

Realized net economics and expectation error are withheld unless all of the following are true:
1. the returned canonical settlement decision identity exactly matches the requested `decision_id`;
2. the source is `phase2_canonical_outcome_ledger`;
3. the record status is `settled`;
4. `settlement_verified === true`.

An XAI audit outcome, transaction hash, submitted state, or simulation result cannot independently satisfy this invariant.

## 5. Validation added

Behavioral tests cover:
- two-leg closed-loop topology;
- three-leg triangular topology;
- missing or discontinuous token edges;
- exact decision identity for canonical settlement;
- settlement verification before realized economics;
- separate expectation-error stage;
- settlement projection availability even when the in-memory XAI audit item is absent;
- backend projection allow-list and exact decision matching.

## 6. Remaining integration limits

This tranche improves route and lifecycle visibility but does not claim the complete master-prompt definition of done.

Still requiring separate work or explicit operator approval:
- a complete route-by-route audit of every master-prompt endpoint and UI consumer;
- additional authoritative route fields if the backend later exposes executable/routing/conflict evidence;
- full historical per-stage timestamps where the backend currently does not expose them;
- end-to-end installed-device tests on Android and iOS;
- native WalletConnect SDK selection, license acceptance and signing-flow validation;
- full accessibility review and native build validation.

No new mutation, execution, settlement, governance, wallet-signing or live-authority capability is enabled by this tranche.

The XAI audit record now carries the same canonical `decision_id` created at the decision boundary. Receipt processing propagates the identity from the pending execution lineage into the XAI record; the XAI engine no longer substitutes a generated UUID. The bounded recent XAI audit cache is restored from its JSONL append-only file after process restart. If an audit item is absent, the exact canonical settlement projection can still be returned independently.

The production ledger repository now provides an indexed `transactions_by_decision_id` lookup over the canonical decision identity in the JSON ledger payload. The XAI detail path uses this query instead of loading the entire ledger; repositories without the indexed method retain a compatibility fallback. This keeps the selected-decision lookup bounded to the matching ledger rows.
