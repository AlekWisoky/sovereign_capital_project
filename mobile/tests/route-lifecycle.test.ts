import assert from 'node:assert/strict';
import test from 'node:test';
import { describeCanonicalRoute } from '../src/domain/routePresentation';
import { getCanonicalDecisionLifecycle } from '../src/api/canonicalLifecycle';
import type { CanonicalRoute } from '../src/domain/canonical';

const API_URL = 'https://api.example.test';

test('two-leg route requires continuous token edges before closed-loop classification', () => {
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

test('three-leg triangular route is classified from backend-supplied topology', () => {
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

test('broken or missing token edges cannot produce a closed-loop token path', () => {
  const route: CanonicalRoute = {
    routeId: 'route-broken',
    legs: [
      { tokenIn: 'A', tokenOut: 'B' },
      { tokenIn: 'C' },
    ],
  };
  const view = describeCanonicalRoute(route);
  assert.equal(view.isContinuous, false);
  assert.equal(view.isClosedLoop, false);
  assert.equal(view.tokenPath.length, 0);
  assert.equal(view.label, 'TWO-LEG ROUTE');
});

const xaiContract = {
  ok: true,
  summaryContract: {
    contractVersion: 'canonical_summary_read_contract_v1',
    truthFamily: 'xai_decision',
    readModel: 'xai_decision_projection_v1',
  },
};

function settledDecisionResponse() {
  return {
    ...xaiContract,
    item: {
      decision_id: 'dec-1',
      ts: 1700000000,
      opportunity_id: 'opp-1',
      route_id: 'route-1',
      strategy: 'flash_arb',
      outcome: { expected_after_costs_wei: '1000', realized_after_gas_wei: '900' },
    },
    canonical_settlement: {
      status: 'settled',
      source: 'phase2_canonical_outcome_ledger',
      decision_id: 'dec-1',
      correlation_id: 'corr-1',
      execution_id: 'exec-1',
      outcome_id: 'out-1',
      sizing_id: 'size-1',
      opportunity_id: 'opp-1',
      route_id: 'route-1',
      action: 'EXECUTE',
      strategy_id: 'strategy-1',
      receipt_id: 'receipt-1',
      tx_hash: '0x' + 'a'.repeat(64),
      expected_net_usd: 4.5,
      realized_net_usd: 4.25,
      settlement_verified: true,
      settled_ts_ms: 1700000001000,
      canonical_lineage: {
        decision_id: 'dec-1',
        sizing_id: 'size-1',
        execution_id: 'exec-1',
        strategy_id: 'strategy-1',
      },
      metadata: {
        governance_allowed: true,
        admission_allowed: true,
        admission_reason_codes: [],
        learning_recorded: true,
        expectation_error: -0.25,
      },
    },
  };
}

function unverifiedDecisionResponse() {
  return {
    ...xaiContract,
    item: { decision_id: 'dec-2', opportunity_id: 'opp-2', outcome: { realized_net_usd: 500 } },
    canonical_settlement: {
      status: 'settled',
      source: 'phase2_canonical_outcome_ledger',
      decision_id: 'dec-2',
      settlement_verified: false,
      expected_net_usd: 10,
      realized_net_usd: 500,
      metadata: { expectation_error: 490 },
    },
  };
}

function mismatchedDecisionResponse() {
  return {
    ...xaiContract,
    item: { decision_id: 'dec-3', correlation_id: 'corr-shared' },
    canonical_settlement: {
      status: 'settled',
      source: 'phase2_canonical_outcome_ledger',
      decision_id: 'dec-other',
      correlation_id: 'corr-shared',
      settlement_verified: true,
      realized_net_usd: 88,
    },
  };
}

function auditMissingDecisionResponse() {
  return {
    ...xaiContract,
    item: null,
    canonical_settlement: {
      status: 'settled',
      source: 'phase2_canonical_outcome_ledger',
      decision_id: 'dec-4',
      settlement_verified: true,
      expected_net_usd: 3,
      realized_net_usd: 2.75,
    },
  };
}

function installFetch(response: unknown) {
  const previous = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return { ok: true, status: 200, json: async () => response } as Response;
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = previous; } };
}

async function loadLifecycle(response: unknown, decisionId: string) {
  const mock = installFetch(response);
  try {
    const detail = await getCanonicalDecisionLifecycle({ baseUrl: API_URL, decisionId });
    return { detail, calls: mock.calls };
  } finally {
    mock.restore();
  }
}

function assertVerifiedLifecycleIdentity(detail: Awaited<ReturnType<typeof getCanonicalDecisionLifecycle>>) {
  assert.equal(detail.opportunityId, 'opp-1');
  assert.equal(detail.routeId, 'route-1');
  assert.equal(detail.strategyId, 'strategy-1');
  assert.equal(detail.stages.find((item) => item.key === 'decision')?.identity, 'dec-1');
  assert.equal(detail.stages.find((item) => item.key === 'sizing')?.identity, 'size-1');
  assert.equal(detail.stages.find((item) => item.key === 'execution')?.identity, 'exec-1');
}

function assertVerifiedLifecycleEconomics(detail: Awaited<ReturnType<typeof getCanonicalDecisionLifecycle>>) {
  assert.equal(detail.settlementVerified, true);
  assert.equal(detail.expectedNetUsd, 4.5);
  assert.equal(detail.realizedNetUsd, 4.25);
  assert.equal(detail.expectationErrorUsd, -0.25);
  assert.equal(detail.sourceStatus.decisionAudit, 'available');
  assert.equal(detail.sourceStatus.canonicalSettlement, 'available');
}

function assertVerifiedLifecycleStages(detail: Awaited<ReturnType<typeof getCanonicalDecisionLifecycle>>) {
  assert.equal(detail.stages.find((item) => item.key === 'governance')?.state, 'allowed');
  assert.equal(detail.stages.find((item) => item.key === 'admission')?.state, 'allowed');
  assert.equal(detail.stages.find((item) => item.key === 'settlement')?.state, 'verified');
  assert.equal(detail.stages.find((item) => item.key === 'expectation_error')?.state, 'verified');
  assert.equal(detail.stages.find((item) => item.key === 'learning')?.state, 'recorded');
}

test('lifecycle joins exact XAI decision and canonical settlement identities', async () => {
  const result = await loadLifecycle(settledDecisionResponse(), 'dec-1');
  assert.deepEqual(result.calls, [`${API_URL}/api/xai/decision/dec-1`]);
  assertVerifiedLifecycleIdentity(result.detail);
  assertVerifiedLifecycleEconomics(result.detail);
  assertVerifiedLifecycleStages(result.detail);
});

test('unverified settlement never exposes realized economics or expectation error', async () => {
  const { detail } = await loadLifecycle(unverifiedDecisionResponse(), 'dec-2');
  assert.equal(detail.settlementVerified, false);
  assert.equal(detail.expectedNetUsd, 10);
  assert.equal(detail.realizedNetUsd, undefined);
  assert.equal(detail.expectationErrorUsd, undefined);
  assert.equal(detail.stages.find((item) => item.key === 'settlement')?.state, 'unverified');
  assert.equal(detail.stages.find((item) => item.key === 'economics')?.state, 'unavailable');
});

test('settlement with another decision id is ignored despite shared correlation context', async () => {
  const { detail } = await loadLifecycle(mismatchedDecisionResponse(), 'dec-3');
  assert.equal(detail.sourceStatus.canonicalSettlement, 'not_found');
  assert.equal(detail.settlementVerified, false);
  assert.equal(detail.realizedNetUsd, undefined);
});

test('canonical settlement remains available when the in-memory XAI audit item is absent', async () => {
  const { detail } = await loadLifecycle(auditMissingDecisionResponse(), 'dec-4');
  assert.equal(detail.sourceStatus.decisionAudit, 'not_found');
  assert.equal(detail.sourceStatus.canonicalSettlement, 'available');
  assert.equal(detail.settlementVerified, true);
  assert.equal(detail.realizedNetUsd, 2.75);
});
