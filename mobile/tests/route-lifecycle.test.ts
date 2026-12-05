import assert from 'node:assert/strict';
import test from 'node:test';
import { describeCanonicalRoute } from '../src/domain/routePresentation';
import { getCanonicalDecisionLifecycle } from '../src/api/canonicalLifecycle';
import type { CanonicalRoute } from '../src/domain/canonical';

test('two-leg flash-arbitrage route is identified as a closed loop only when token continuity is present', () => {
  const route: CanonicalRoute = {
    routeId: 'route-2',
    legs: [
      { tokenIn: '0xAAA', tokenOut: '0xBBB' },
      { tokenIn: '0xBBB', tokenOut: '0xAAA' },
    ],
  };
  const view = describeCanonicalRoute(route);
  assert.equal(view.label, 'TWO-LEG CLOSED LOOP');
  assert.equal(view.isClosedLoop, true);
  assert.equal(view.isContinuous, true);
  assert.deepEqual(view.tokenPath, ['0xAAA', '0xBBB', '0xAAA']);
});

test('three-leg triangular route is identified from supplied backend token topology', () => {
  const route: CanonicalRoute = {
    routeId: 'route-3',
    legs: [
      { tokenIn: 'A', tokenOut: 'B' },
      { tokenIn: 'B', tokenOut: 'C' },
      { tokenIn: 'C', tokenOut: 'A' },
    ],
  };
  const view = describeCanonicalRoute(route);
  assert.equal(view.label, 'TRIANGULAR · THREE-HOP LOOP');
  assert.equal(view.isClosedLoop, true);
  assert.equal(view.legCount, 3);
});

test('route with a broken intermediate token edge is never labeled a closed loop', () => {
  const route: CanonicalRoute = {
    routeId: 'route-broken',
    legs: [
      { tokenIn: 'A', tokenOut: 'B' },
      { tokenIn: 'C', tokenOut: 'A' },
    ],
  };
  const view = describeCanonicalRoute(route);
  assert.equal(view.isContinuous, false);
  assert.equal(view.isClosedLoop, false);
  assert.equal(view.label, 'TWO-LEG ROUTE');
});

function installFetch(responses: Record<string, unknown>) {
  const previous = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const response = Object.entries(responses).find(([suffix]) => url.endsWith(suffix))?.[1];
    if (!response) throw new Error(`unexpected_endpoint:${url}`);
    return { ok: true, status: 200, json: async () => response } as Response;
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = previous; } };
}

const contract = (truthFamily: string, readModel: string) => ({
  ok: true,
  summaryContract: { contractVersion: 'canonical_summary_read_contract_v1', truthFamily, readModel },
});

test('lifecycle joins XAI audit and settlement only on exact canonical decision_id', async () => {
  const xai = {
    ...contract('xai_decision', 'xai_decision_projection_v1'),
    item: {
      decision_id: 'dec-1',
      ts: 1700000000,
      opportunity_id: 'opp-1',
      route_id: 'route-1',
      strategy: 'flash_arb',
      outcome: { expected_after_costs_wei: '1000', realized_after_gas_wei: '900' },
    },
  };
  const fund = {
    ...contract('fund', 'fund_summary_projection_v1'),
    ledger: {
      transactions: [
        {
          tx_type: 'receipt_settlement',
          receipt_id: 'receipt-wrong',
          metadata: {
            decision_id: 'dec-other',
            correlation_id: 'same-correlation-is-not-an-identity-fallback',
            settlement_verified: true,
            realized_net_usd: 999,
          },
        },
        {
          tx_type: 'receipt_settlement',
          receipt_id: 'receipt-1',
          ts_ms: 1700000001000,
          metadata: {
            canonical_lineage: {
              decision_id: 'dec-1',
              correlation_id: 'corr-1',
              opportunity_id: 'opp-1',
              route_id: 'route-1',
              sizing_id: 'size-1',
              execution_id: 'exec-1',
              outcome_id: 'out-1',
              strategy_id: 'strategy-1',
            },
            receipt_id: 'receipt-1',
            tx_hash: '0x' + 'a'.repeat(64),
            settlement_verified: true,
            truth_verified: true,
            expected_net_usd: 4.5,
            realized_net_usd: 4.25,
            expectation_error: -0.25,
            learning_recorded: true,
            action: 'EXECUTE',
          },
        },
      ],
    },
  };
  const { calls, restore } = installFetch({
    '/api/xai/decision/dec-1': xai,
    '/api/fund/summary': fund,
  });
  try {
    const detail = await getCanonicalDecisionLifecycle('https://api.example.test', 'dec-1');
    assert.equal(calls.length, 2);
    assert.equal(detail.opportunityId, 'opp-1');
    assert.equal(detail.routeId, 'route-1');
    assert.equal(detail.strategyId, 'strategy-1');
    assert.equal(detail.settlementVerified, true);
    assert.equal(detail.expectedNetUsd, 4.5);
    assert.equal(detail.realizedNetUsd, 4.25);
    assert.equal(detail.expectationErrorUsd, -0.25);
    assert.equal(detail.sourceStatus.decisionAudit, 'available');
    assert.equal(detail.sourceStatus.fundLedger, 'available');
    assert.equal(detail.stages.find((item) => item.key === 'sizing')?.identity, 'size-1');
    assert.equal(detail.stages.find((item) => item.key === 'execution')?.identity, 'exec-1');
    assert.equal(detail.stages.find((item) => item.key === 'settlement')?.state, 'verified');
    assert.equal(detail.stages.find((item) => item.key === 'learning')?.state, 'recorded');
  } finally {
    restore();
  }
});

test('unverified or unmatched ledger evidence never exposes realized economics', async () => {
  const xai = {
    ...contract('xai_decision', 'xai_decision_projection_v1'),
    item: { decision_id: 'dec-2', opportunity_id: 'opp-2', outcome: { realized_net_usd: 500 } },
  };
  const fund = {
    ...contract('fund', 'fund_summary_projection_v1'),
    ledger: {
      transactions: [{
        tx_type: 'receipt_settlement',
        receipt_id: 'receipt-2',
        metadata: {
          canonical_lineage: { decision_id: 'dec-2' },
          settlement_verified: false,
          realized_net_usd: 500,
        },
      }],
    },
  };
  const { restore } = installFetch({
    '/api/xai/decision/dec-2': xai,
    '/api/fund/summary': fund,
  });
  try {
    const detail = await getCanonicalDecisionLifecycle('https://api.example.test', 'dec-2');
    assert.equal(detail.settlementVerified, false);
    assert.equal(detail.realizedNetUsd, undefined);
    assert.equal(detail.expectationErrorUsd, undefined);
    assert.equal(detail.stages.find((item) => item.key === 'settlement')?.state, 'unverified');
    assert.equal(detail.stages.find((item) => item.key === 'economics')?.state, 'unavailable');
  } finally {
    restore();
  }
});

test('correlation-only ledger match is ignored and realized values remain withheld', async () => {
  const xai = {
    ...contract('xai_decision', 'xai_decision_projection_v1'),
    item: { decision_id: 'dec-3', correlation_id: 'corr-shared' },
  };
  const fund = {
    ...contract('fund', 'fund_summary_projection_v1'),
    ledger: {
      transactions: [{
        tx_type: 'receipt_settlement',
        metadata: {
          canonical_lineage: { decision_id: 'dec-not-3', correlation_id: 'corr-shared' },
          settlement_verified: true,
          realized_net_usd: 88,
        },
      }],
    },
  };
  const { restore } = installFetch({
    '/api/xai/decision/dec-3': xai,
    '/api/fund/summary': fund,
  });
  try {
    const detail = await getCanonicalDecisionLifecycle('https://api.example.test', 'dec-3');
    assert.equal(detail.sourceStatus.fundLedger, 'no_matching_settlement');
    assert.equal(detail.settlementVerified, false);
    assert.equal(detail.realizedNetUsd, undefined);
  } finally {
    restore();
  }
});
