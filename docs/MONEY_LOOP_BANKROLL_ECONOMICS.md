# MoneyLoop and Bankroll economics contract

## Authority and defaults

- Backend Bankroll state is the sole source of reinvestment readiness and amount.
- `auto_reinvest_enabled` defaults to false and is changed only through Command Center → Governance Rules.
- `reinvest_rate_pct` defaults to 0. A positive rate does not independently enable reinvestment.
- `unit_token_address` must be configured before net token-equivalent profits can be accumulated.

## Canonical settlement basis

Each settled receipt contributes to reinvestment only when all of these are available:

1. Canonical signed `net_realized_usd` after gas and borrowing costs.
2. The capital-admission `requested_notional_usd` for the trade.
3. The route envelope's first `token_path` asset address.
4. A match between that input asset and the configured unit token.

The per-settlement token-equivalent net profit is:

`amount_in_wei × (signed_pnl_usd / amount_in_usd)`

This is accumulated only in the configured token denomination. Positive and negative settlements both update the accumulator; losses offset earlier gains. Raw `realized_profit_wei` remains a separate gross analytics field and is not used as the reinvestment basis.

## Readiness reasons

- `auto_reinvest_disabled`
- `reinvest_rate_zero`
- `reinvestment_asset_unconfigured`
- `reinvestment_asset_basis_unavailable`
- `net_realized_pnl_non_positive`
- `net_reinvestable_profit_non_positive`
- `ready`

The backend reports this state through Bankroll state, the admin settings readback, and the capital-truth reconciliation projection.

## Next borrow amount

1. Start with configured base borrow amount.
2. Add `net_reinvestable_profit_wei × reinvest_rate_pct / 100` only when readiness is `ready`.
3. Apply Kelly sizing only when enough versioned USD-return samples exist.
4. Apply fail-streak reduction.
5. Enforce `max_borrow_amount_wei` last, after all multipliers and reductions.

Kelly samples use `signed_pnl_usd / amount_in_usd`, not USD divided by raw wei. Persisted histories without the `usd_return_v1` basis version are cleared rather than reused.

## Controls

- Command Center Governance Rules is the only enable/disable surface. Enabling is a posture-widening change and requires a reason and the configured mutation/governance gates.
- Setup synchronizes `reinvest_rate`, `unit_token_address`, `base_borrow_amount`, and `max_borrow_amount` through the guarded settings endpoint. It verifies the backend readback.
- A missing or mismatched unit-token basis blocks compounding; it does not fall back to mixing raw amounts from different assets.

## Treasury borrow tiers

The Treasury cap starts at `aggressiveness_base_borrow_mult`, then applies the level multiplier (LOW 1.00, MODERATE 1.15, HIGH 1.35, MAXIMUM 1.60) and bounded urgency adjustment. The result is clamped between the configured minimum and maximum borrow multipliers. Governance can still reduce the effective cap.
