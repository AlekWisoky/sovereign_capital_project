import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import {
  CANONICAL_READ_CONTRACTS,
  MUTATION_CONTRACTS,
  canonicalCommandCenterAuditTail,
  canonicalCommandCenterControl,
  canonicalCommandCenterExplain,
  canonicalCommandCenterSnapshot,
  canonicalCapitalExplain,
  canonicalEngineState,
  canonicalExecutionQuality,
  canonicalFundSummary,
  canonicalKdsState,
  canonicalLaunchFamilyDetail,
  canonicalLaunchState,
  canonicalMevState,
  canonicalBlockspaceState,
  canonicalReliabilityState,
  canonicalRiskLiveState,
  canonicalServiceHealth,
  canonicalSpreadOpportunities,
  canonicalWealthGoal,
  canonicalXaiDecision,
  canonicalXaiLatest,
} from "../src/api/canonicalContracts";
import {
  getAlphaMarketplaceSnapshot,
  getBlockspaceState,
  getCanonicalSystemSnapshot,
  getMevState,
  getXaiDecision,
  normalizeActivityFeed,
  normalizeBlockspaceState,
  normalizeCapitalTruth,
  normalizeMevState,
  normalizeOpportunity,
  normalizeRuntimeHealth,
  normalizeSimulationEvidence,
  normalizeTransaction,
} from "../src/api/canonical";
import { combineDataFreshness, normalizeBackendFreshness } from "../src/domain/canonical";
import { getAlphaMarketplace } from "../src/api/alphaMarketplace";
import { Reconciler } from "../src/api/reconciliation";
import { sanitizeDiagnosticText } from "../src/api/diagnosticSanitizer";
import { guardMutation, type MutationGuardContext } from "../src/api/mutationGuard";

test("diagnostic sanitization redacts provider path credentials without damaging ordinary endpoints", () => {
  const secrets = [
    "alchemy-path-secret-01",
    "infura-project-secret-02",
    "quicknode-path-secret-03",
    "quicknode-ws-secret-04",
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ123456",
  ];
  const raw = [
    "https://eth-mainnet.g.alchemy.com/v2/alchemy-path-secret-01",
    "https://mainnet.infura.io/v3/infura-project-secret-02",
    "https://example.quiknode.pro/quicknode-path-secret-03",
    "wss://example.quiknode.pro/quicknode-ws-secret-04",
    "https://rpc.example.test/v1/ABCDEFGHIJKLMNOPQRSTUVWXYZ123456",
    "https://api.example.test/api/commandcenter/snapshot",
    "wss://api.example.test/ws/summary",
  ].join(" ");
  const sanitized = sanitizeDiagnosticText(raw);
  assert.ok(sanitized);
  for (const secret of secrets) assert.equal(sanitized.includes(secret), false, `leaked ${secret}`);
  assert.ok(sanitized.includes("[redacted]"));
  assert.ok(sanitized.includes("https://api.example.test/api/commandcenter/snapshot"));
  assert.ok(sanitized.includes("wss://api.example.test/ws/summary"));
});

type FetchCall = { url: string; init?: RequestInit };

function installFetch(response: unknown): { calls: FetchCall[]; restore: () => void } {
  const calls: FetchCall[] = [];
  const previous = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return {
      ok: true,
      status: 200,
      json: async () => response,
    } as Response;
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = previous; } };
}

const canonical = (truthFamily: string, readModel: string) => ({
  ok: true,
  summaryContract: {
    contractVersion: "canonical_summary_read_contract_v1",
    truthFamily,
    readModel,
  },
});

test("canonical read adapters preserve the existing summary contract and exact endpoint", async () => {
  const response = canonical(
    CANONICAL_READ_CONTRACTS.commandCenterAuditTail.truthFamily,
    CANONICAL_READ_CONTRACTS.commandCenterAuditTail.readModel,
  );
  const { calls, restore } = installFetch(response);
  try {
    await canonicalCommandCenterAuditTail("https://api.example.test", 7, "secret");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://api.example.test/api/commandcenter/audit/tail?limit=7");
    assert.equal(calls[0].init?.method, undefined);
    assert.deepEqual((calls[0].init?.headers ?? {}), { "X-Admin-Key": "secret" });
  } finally {
    restore();
  }
});

test("parameterized canonical adapters encode path parameters and validate read-model identity", async () => {
  const response = canonical(
    CANONICAL_READ_CONTRACTS.launchFamilyDetail.truthFamily,
    CANONICAL_READ_CONTRACTS.launchFamilyDetail.readModel,
  );
  const { calls, restore } = installFetch(response);
  try {
    await canonicalLaunchFamilyDetail("https://api.example.test", "family/a", "secret");
    assert.equal(calls[0].url, "https://api.example.test/api/launch/family/family%2Fa");
  } finally {
    restore();
  }
});

test("canonical spread-opportunity adapter enforces the declared projection identity", async () => {
  const response = {
    ...canonical(
      CANONICAL_READ_CONTRACTS.spreadOpportunities.truthFamily,
      CANONICAL_READ_CONTRACTS.spreadOpportunities.readModel,
    ),
    items: [],
  };
  const { calls, restore } = installFetch(response);
  try {
    const out = await canonicalSpreadOpportunities("https://api.example.test", "secret");
    assert.deepEqual(out.items, []);
    assert.equal(calls[0].url, "https://api.example.test/api/spread/opportunities");
    assert.equal(calls[0].init?.method, undefined);
  } finally {
    restore();
  }
});

test("canonical adapter rejects a mismatched backend truth family", async () => {
  const response = canonical("wrong_family", CANONICAL_READ_CONTRACTS.xaiDecision.readModel);
  const { restore } = installFetch(response);
  await assert.rejects(
    () => canonicalXaiDecision("https://api.example.test", "decision/1"),
    /canonical_truth_family_mismatch/,
  );
  restore();
});

test("mutation contracts encode backend capability and preserve admin-key authorization", async () => {
  assert.equal(MUTATION_CONTRACTS.commandCenterControl.method, "POST");
  assert.equal(MUTATION_CONTRACTS.commandCenterControl.path, "/api/commandcenter/control");
  assert.equal(MUTATION_CONTRACTS.commandCenterControl.capability, "admin:write");
  assert.equal(MUTATION_CONTRACTS.launchMode.capability, "admin:write");
  assert.equal(MUTATION_CONTRACTS.tradeOpportunity.capability, "execute");
  assert.equal(MUTATION_CONTRACTS.tradeOpportunity.authority, "execution");
  assert.equal(MUTATION_CONTRACTS.tradeOpportunity.requiresLiveAuthority, true);
  assert.equal(MUTATION_CONTRACTS.withdrawExecute.capability, "admin:write");
  assert.equal(MUTATION_CONTRACTS.withdrawExecute.authority, "capital_write");
  assert.equal(MUTATION_CONTRACTS.withdrawExecute.requiresLiveAuthority, true);

  const response = { ok: true };
  const { calls, restore } = installFetch(response);
  try {
    await canonicalCommandCenterControl(
      "https://api.example.test",
      { auto_trading: false },
      "operator-confirmed",
      "secret",
    );
    assert.equal(calls[0].url, "https://api.example.test/api/commandcenter/control");
    assert.equal(calls[0].init?.method, "POST");
    assert.equal(calls[0].init?.headers && (calls[0].init?.headers as Record<string, string>)["X-Admin-Key"], "secret");
    assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
      patch: { auto_trading: false },
      reason: "operator-confirmed",
    });
  } finally {
    restore();
  }
});

test("canonical engine adapter uses GET and its declared engine projection identity", async () => {
  const response = {
    ...canonical(
      CANONICAL_READ_CONTRACTS.enginesState.truthFamily,
      CANONICAL_READ_CONTRACTS.enginesState.readModel,
    ),
    summary: { engines: [] },
  };
  const { calls, restore } = installFetch(response);
  try {
    const out = await canonicalEngineState("https://api.example.test");
    assert.equal(out.summaryContract?.truthFamily, "engine_state");
    assert.equal(calls[0].url, "https://api.example.test/api/engines/state");
    assert.equal(calls[0].init?.method, undefined);
  } finally {
    restore();
  }
});


test("command-center provider routes canonical reads through the typed contract layer", () => {
  const source = readFileSync("src/commandCenter/provider.ts", "utf8");
  assert.match(source, /canonicalCommandCenterSnapshot/);
  assert.match(source, /canonicalEngineState/);
  assert.match(source, /canonicalFundSummary/);
  assert.match(source, /canonicalExecutionQuality/);
  assert.match(source, /canonicalRiskLiveState/);
  assert.match(source, /canonicalServiceHealth/);
  assert.match(source, /canonicalCommandCenterControl/);
  assert.doesNotMatch(source, /apiGet\(baseUrl,\s*["']\/api\/(commandcenter\/snapshot|engines\/state|fund\/summary|system\/execution\/quality|risk\/live-state|system\/services)/);
});


test("decision adapter preserves one canonical lifecycle lineage", async () => {
  const response = {
    ...canonical(CANONICAL_READ_CONTRACTS.xaiDecision.truthFamily, CANONICAL_READ_CONTRACTS.xaiDecision.readModel),
    item: {
      decision_id: "dec-1",
      admission_allowed: true,
      admission_reason_codes: [],
      sizing_id: "size-1",
      required_capital_usd: 25,
      execution_id: "exec-1",
      receipt_id: "rcpt-1",
      tx_hash: "0xabc",
      outcome_id: "out-1",
      settlement_verified: true,
      realized_net_profit_usd: 1.25,
      learning_recorded: true,
      expectation_error_usd: -0.25,
    },
  };
  const { restore } = installFetch(response);
  try {
    const out = await getXaiDecision("https://api.example.test", "dec-1");
    assert.equal(out.lifecycle?.decision.decisionId, "dec-1");
    assert.equal(out.lifecycle?.sizing.sizingId, "size-1");
    assert.equal(out.lifecycle?.execution.executionId, "exec-1");
    assert.equal(out.lifecycle?.receipt.receiptId, "rcpt-1");
    assert.equal(out.lifecycle?.settlement.outcomeId, "out-1");
    assert.equal(out.lifecycle?.settlement.verified, true);
    assert.equal(out.lifecycle?.learning.recorded, true);
  } finally {
    restore();
  }
});

// ---------------------------------------------------------------------------
// Prompt 01A contract-freeze gate.
// These tests freeze the *existing* canonical contracts. They assert only what
// the current implementation already declares; they do not invent endpoints,
// truth families, read models, authorities, or lifecycle identifiers.
// ---------------------------------------------------------------------------

test("canonical endpoint identity: every read contract is GET on a unique /api path", () => {
  const entries = Object.entries(CANONICAL_READ_CONTRACTS);
  assert.ok(entries.length > 0);
  const seenPaths = new Set<string>();
  const seenKeys = new Set<string>();
  for (const [key, contract] of entries) {
    assert.equal(seenKeys.has(key), false, `duplicate canonical contract key: ${key}`);
    seenKeys.add(key);
    assert.equal(contract.method, "GET", `read contract ${key} must be GET`);
    assert.match(contract.path, /^\/api\//, `read contract ${key} must target /api`);
    assert.equal(seenPaths.has(contract.path), false, `duplicate canonical endpoint: ${contract.path}`);
    seenPaths.add(contract.path);
    assert.equal(typeof contract.truthFamily, "string");
    assert.equal(typeof contract.readModel, "string");
  }
});

test("canonical endpoint identity: adapters hit the declared endpoint exactly, with no fallback", async () => {
  type Contract = (typeof CANONICAL_READ_CONTRACTS)[keyof typeof CANONICAL_READ_CONTRACTS];
  const cases: Array<{ contract: Contract; call: (base: string) => Promise<unknown> }> = [
    { contract: CANONICAL_READ_CONTRACTS.commandCenterSnapshot, call: (b) => canonicalCommandCenterSnapshot(b) },
    { contract: CANONICAL_READ_CONTRACTS.commandCenterExplain, call: (b) => canonicalCommandCenterExplain(b) },
    { contract: CANONICAL_READ_CONTRACTS.enginesState, call: (b) => canonicalEngineState(b) },
    { contract: CANONICAL_READ_CONTRACTS.fundSummary, call: (b) => canonicalFundSummary(b) },
    { contract: CANONICAL_READ_CONTRACTS.spreadOpportunities, call: (b) => canonicalSpreadOpportunities(b) },
    { contract: CANONICAL_READ_CONTRACTS.launchState, call: (b) => canonicalLaunchState(b) },
    { contract: CANONICAL_READ_CONTRACTS.reliabilityState, call: (b) => canonicalReliabilityState(b) },
    { contract: CANONICAL_READ_CONTRACTS.kdsState, call: (b) => canonicalKdsState(b) },
    { contract: CANONICAL_READ_CONTRACTS.riskLiveState, call: (b) => canonicalRiskLiveState(b) },
    { contract: CANONICAL_READ_CONTRACTS.executionQuality, call: (b) => canonicalExecutionQuality(b) },
    { contract: CANONICAL_READ_CONTRACTS.serviceHealth, call: (b) => canonicalServiceHealth(b) },
    { contract: CANONICAL_READ_CONTRACTS.capitalExplain, call: (b) => canonicalCapitalExplain(b) },
    { contract: CANONICAL_READ_CONTRACTS.wealthGoal, call: (b) => canonicalWealthGoal(b) },
  ];
  for (const { contract, call } of cases) {
    const { calls, restore } = installFetch(canonical(contract.truthFamily, contract.readModel));
    try {
      await call("https://api.example.test");
      assert.equal(calls.length, 1, `${contract.path} issued ${calls.length} calls`);
      assert.equal(calls[0].url, `https://api.example.test${contract.path}`);
      assert.equal(calls[0].init?.method, undefined);
    } finally {
      restore();
    }
  }
});

test("truth-family identity: a matching truth family is accepted", async () => {
  const response = {
    ...canonical(
      CANONICAL_READ_CONTRACTS.xaiLatest.truthFamily,
      CANONICAL_READ_CONTRACTS.xaiLatest.readModel,
    ),
    items: [],
  };
  const { restore } = installFetch(response);
  try {
    const out = await canonicalXaiLatest("https://api.example.test");
    assert.equal(out.summaryContract?.truthFamily, CANONICAL_READ_CONTRACTS.xaiLatest.truthFamily);
  } finally {
    restore();
  }
});

test("truth-family identity: a mismatched truth family fails closed", async () => {
  const response = canonical("not_spread_opportunities", CANONICAL_READ_CONTRACTS.spreadOpportunities.readModel);
  const { restore } = installFetch(response);
  try {
    await assert.rejects(
      () => canonicalSpreadOpportunities("https://api.example.test"),
      /canonical_truth_family_mismatch/,
    );
  } finally {
    restore();
  }
});

test("read-model identity: a mismatched read model fails closed", async () => {
  const response = canonical(CANONICAL_READ_CONTRACTS.enginesState.truthFamily, "not_the_engine_projection");
  const { restore } = installFetch(response);
  try {
    await assert.rejects(
      () => canonicalEngineState("https://api.example.test"),
      /canonical_read_model_mismatch/,
    );
  } finally {
    restore();
  }
});

test("read-model identity: a missing summary contract fails closed", async () => {
  const { restore } = installFetch({ ok: true });
  try {
    await assert.rejects(
      () => canonicalServiceHealth("https://api.example.test"),
      /canonical_contract_missing/,
    );
  } finally {
    restore();
  }
});

test("mutation authority: existing mutation contracts preserve their authority boundaries", () => {
  const control = MUTATION_CONTRACTS.commandCenterControl;
  assert.equal(control.authority, "control");
  assert.equal(control.capability, "admin:write");
  assert.equal(control.requiresLiveAuthority, false);

  const execution = MUTATION_CONTRACTS.tradeOpportunity;
  assert.equal(execution.authority, "execution");
  assert.equal(execution.capability, "execute");
  assert.equal(execution.requiresLiveAuthority, true);

  const capitalWrite = MUTATION_CONTRACTS.withdrawExecute;
  assert.equal(capitalWrite.authority, "capital_write");
  assert.equal(capitalWrite.capability, "admin:write");
  assert.equal(capitalWrite.requiresLiveAuthority, true);

  const chainControl = MUTATION_CONTRACTS.selectChain;
  assert.equal(chainControl.authority, "chain_control");
  assert.equal(chainControl.capability, "admin:write");
  assert.equal(chainControl.requiresLiveAuthority, false);

  const allowedAuthorities = new Set(["control", "execution", "capital_write", "chain_control"]);
  const seenPaths = new Set<string>();
  for (const [key, contract] of Object.entries(MUTATION_CONTRACTS)) {
    assert.equal(contract.method, "POST", `${key} must be POST`);
    assert.equal(allowedAuthorities.has(contract.authority), true, `${key} has unknown authority`);
    assert.equal(seenPaths.has(contract.path), false, `duplicate mutation endpoint: ${contract.path}`);
    seenPaths.add(contract.path);
  }
});

test("mutation authority: guarded mutations stay fail-closed without satisfying authority", () => {
  const base: MutationGuardContext = {
    role: "operator",
    locked: false,
    adminKeyPresent: true,
    backendReachable: true,
    backendLiveAuthority: false,
    explicitConfirmation: true,
  };

  assert.deepEqual(guardMutation("execution", base), { allowed: false, reasonCode: "live_authority_disabled" });
  assert.deepEqual(guardMutation("withdrawal", base), { allowed: false, reasonCode: "live_authority_disabled" });
  assert.deepEqual(guardMutation("settings", { ...base, adminKeyPresent: false }), { allowed: false, reasonCode: "admin_key_required" });
  assert.deepEqual(guardMutation("chain_control", { ...base, explicitConfirmation: false }), { allowed: false, reasonCode: "explicit_confirmation_required" });
  assert.deepEqual(guardMutation("settings", { ...base, backendReachable: false }), { allowed: false, reasonCode: "backend_unavailable" });
  assert.deepEqual(guardMutation("settings", { ...base, role: "read_only" }), { allowed: false, reasonCode: "operator_required" });
  assert.deepEqual(guardMutation("settings", { ...base, locked: true }), { allowed: false, reasonCode: "operator_locked" });
  assert.deepEqual(guardMutation("settings", base), { allowed: true });
});

test("reconciliation semantics: authoritative observations replace canonical value", () => {
  const reconciler = new Reconciler<{ value: number }>();
  assert.equal(reconciler.acceptRealtime({ value: 1 }, 100, 1_000), true);
  assert.equal(reconciler.acceptAuthoritative({ value: 2 }, 200, 2_000), true);
  const state = reconciler.snapshot(2_000);
  assert.deepEqual(state.value, { value: 2 });
  assert.deepEqual(state.advisoryValue, { value: 1 });
  assert.equal(state.meta.lastSource, "authoritative");
});

test("reconciliation semantics: older authoritative observations cannot overwrite newer ones", () => {
  const reconciler = new Reconciler<{ value: number }>();
  assert.equal(reconciler.acceptAuthoritative({ value: 10 }, 500, 1_000), true);
  assert.equal(reconciler.acceptAuthoritative({ value: 9 }, 400, 2_000), false);
  assert.deepEqual(reconciler.snapshot(2_000).value, { value: 10 });
  assert.equal(reconciler.snapshot(2_000).meta.authoritativeVersion, 1);
});

test("reconciliation semantics: realtime observations remain advisory and never become canonical", () => {
  const reconciler = new Reconciler<{ value: number }>();
  assert.equal(reconciler.acceptAuthoritative({ value: 10 }, 500, 1_000), true);
  assert.equal(reconciler.acceptRealtime({ value: 11 }, 600, 1_100), true);
  const state = reconciler.snapshot(1_100);
  assert.deepEqual(state.value, { value: 10 });
  assert.deepEqual(state.advisoryValue, { value: 11 });
  assert.equal(state.meta.authoritativeVersion, 1);
  assert.equal(state.meta.realtimeVersion, 1);
});

test("reconciliation semantics: realtime observations do not refresh canonical freshness", () => {
  const reconciler = new Reconciler<{ value: number }>();
  assert.equal(reconciler.acceptAuthoritative({ value: 1 }, 100, 1_000), true);
  assert.equal(reconciler.acceptRealtime({ value: 2 }, 200, 15_000), true);
  const state = reconciler.snapshot(15_000);
  assert.equal(state.meta.lastAuthoritativeAtMs, 1_000);
  assert.notEqual(state.freshness, "fresh");
  assert.equal(state.freshness, "degraded");
  assert.equal(reconciler.snapshot(22_001).freshness, "stale");
});

test("reconciliation semantics: version counters remain monotonic", () => {
  const reconciler = new Reconciler<{ value: number }>();
  assert.equal(reconciler.snapshot(0).meta.authoritativeVersion, 0);
  assert.equal(reconciler.acceptAuthoritative({ value: 1 }, 100, 1_000), true);
  assert.equal(reconciler.snapshot(1_000).meta.authoritativeVersion, 1);
  assert.equal(reconciler.acceptAuthoritative({ value: 2 }, 200, 2_000), true);
  assert.equal(reconciler.snapshot(2_000).meta.authoritativeVersion, 2);

  assert.equal(reconciler.acceptRealtime({ value: 3 }, 300, 3_000), true);
  assert.equal(reconciler.snapshot(3_000).meta.realtimeVersion, 1);
  assert.equal(reconciler.acceptRealtime({ value: 4 }, 400, 4_000), true);
  assert.equal(reconciler.snapshot(4_000).meta.realtimeVersion, 2);

  const rejected = reconciler.acceptRealtime({ value: 5 }, 250, 5_000);
  assert.equal(rejected, false);
  assert.equal(reconciler.snapshot(5_000).meta.realtimeVersion, 2);
});

test("lifecycle identifiers survive normalization without being renamed or dropped", () => {
  const raw = {
    decision_id: "dec-1",
    correlation_id: "corr-1",
    execution_id: "exec-1",
    receipt_id: "rcpt-1",
    outcome_id: "out-1",
    sizing_id: "size-1",
    opportunity_id: "opp-1",
    route_id: "route-1",
    action: "execute",
    tx_hash: "0xabc",
  };
  const normalized = normalizeTransaction(raw);
  assert.equal(normalized.decisionId, "dec-1");
  assert.equal(normalized.correlationId, "corr-1");
  assert.equal(normalized.executionId, "exec-1");
  assert.equal(normalized.receiptId, "rcpt-1");
  assert.equal(normalized.outcomeId, "out-1");
  assert.equal(normalized.sizingId, "size-1");
  assert.equal(normalized.opportunityId, "opp-1");
  assert.equal(normalized.routeId, "route-1");
  assert.equal(normalized.action, "execute");
});

test("lifecycle identifiers accept the camelCase representation without replacement", () => {
  const normalized = normalizeTransaction({
    decisionId: "dec-2",
    correlationId: "corr-2",
    executionId: "exec-2",
    receiptId: "rcpt-2",
    outcomeId: "out-2",
    sizingId: "size-2",
    opportunityId: "opp-2",
    routeId: "route-2",
  });
  assert.equal(normalized.decisionId, "dec-2");
  assert.equal(normalized.correlationId, "corr-2");
  assert.equal(normalized.executionId, "exec-2");
  assert.equal(normalized.receiptId, "rcpt-2");
  assert.equal(normalized.outcomeId, "out-2");
  assert.equal(normalized.sizingId, "size-2");
  assert.equal(normalized.opportunityId, "opp-2");
  assert.equal(normalized.routeId, "route-2");
});

test("lifecycle identifiers are never fabricated when absent", () => {
  const normalized = normalizeTransaction({ decision_id: "dec-only" });
  assert.equal(normalized.decisionId, "dec-only");
  assert.equal(normalized.correlationId, undefined);
  assert.equal(normalized.executionId, undefined);
  assert.equal(normalized.receiptId, undefined);
  assert.equal(normalized.outcomeId, undefined);
  assert.equal(normalized.sizingId, undefined);
  assert.equal(normalized.routeId, undefined);
});

test("decision adapter preserves correlation and route identity across the contract boundary", async () => {
  const response = {
    ...canonical(CANONICAL_READ_CONTRACTS.xaiDecision.truthFamily, CANONICAL_READ_CONTRACTS.xaiDecision.readModel),
    item: {
      decision_id: "dec-9",
      correlation_id: "corr-9",
      execution_id: "exec-9",
      receipt_id: "rcpt-9",
      outcome_id: "out-9",
      sizing_id: "size-9",
      opportunity_id: "opp-9",
      route_id: "route-9",
      action: "hold",
    },
  };
  const { restore } = installFetch(response);
  try {
    const out = await getXaiDecision("https://api.example.test", "dec-9");
    assert.equal(out.decisionId, "dec-9");
    assert.equal(out.correlationId, "corr-9");
    assert.equal(out.executionId, "exec-9");
    assert.equal(out.receiptId, "rcpt-9");
    assert.equal(out.outcomeId, "out-9");
    assert.equal(out.sizingId, "size-9");
    assert.equal(out.opportunityId, "opp-9");
    assert.equal(out.routeId, "route-9");
    assert.equal(out.action, "hold");
    assert.equal(out.lifecycle?.decision.decisionId, "dec-9");
  } finally {
    restore();
  }
});

test("backend command-center provider fails closed instead of substituting demo metrics", () => {
  const providerSource = readFileSync("src/commandCenter/provider.ts", "utf8");
  const marker = "// A failed canonical read must remain unavailable/degraded.";
  const start = providerSource.indexOf(marker);
  assert.notEqual(start, -1, "backend provider must document its canonical-read failure boundary");

  const end = providerSource.indexOf("    setControls:", start);
  assert.notEqual(end, -1, "canonical-read failure boundary must terminate before provider commands");

  const failureBoundary = providerSource.slice(start, end);
  assert.match(failureBoundary, /throw error/);
  assert.equal(failureBoundary.includes("...DEMO_SNAPSHOT,"), false);
  assert.equal(failureBoundary.includes("/api/state"), false);
});

test("canonical system snapshot reuses the provider fund observation for activity", async () => {
  const calls: string[] = [];
  const previous = globalThis.fetch;
  const fundObservation = {
    summary: { omar: { recommendation: "observe" } },
    ledger: {
      transactions: [{
        transaction_id: "tx-1",
        decision_id: "decision-1",
        tx_hash: "0xabc",
        settlement_verified: false,
      }],
    },
  };

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    let body: unknown;
    if (url.pathname === "/health") {
      body = { ok: true };
    } else if (url.pathname === CANONICAL_READ_CONTRACTS.spreadOpportunities.path) {
      body = { ...canonical(
        CANONICAL_READ_CONTRACTS.spreadOpportunities.truthFamily,
        CANONICAL_READ_CONTRACTS.spreadOpportunities.readModel,
      ), opps: [] };
    } else if (url.pathname === CANONICAL_READ_CONTRACTS.xaiLatest.path) {
      body = { ...canonical(
        CANONICAL_READ_CONTRACTS.xaiLatest.truthFamily,
        CANONICAL_READ_CONTRACTS.xaiLatest.readModel,
      ), items: [] };
    } else if (url.pathname === CANONICAL_READ_CONTRACTS.wealthGoal.path) {
      body = { ...canonical(
        CANONICAL_READ_CONTRACTS.wealthGoal.truthFamily,
        CANONICAL_READ_CONTRACTS.wealthGoal.readModel,
      ), goal: {} };
    } else {
      body = { ok: false, error: "unexpected_request" };
    }
    return {
      ok: true,
      status: 200,
      json: async () => body,
    } as Response;
  }) as typeof fetch;

  try {
    const snapshot = await getCanonicalSystemSnapshot(
      "https://api.example.test",
      undefined,
      fundObservation,
    );
    assert.equal(snapshot.activity.transactions.length, 1);
    assert.equal(snapshot.activity.transactions[0].transactionId, "tx-1");
    assert.equal(snapshot.activity.transactions[0].decisionId, "decision-1");
    assert.equal(snapshot.mev.status, "unavailable");
    assert.equal(snapshot.blockspace.status, "unavailable");
    assert.deepEqual(snapshot.alphaMarketplace.items, []);
    assert.equal(snapshot.freshness, "unavailable");
    assert.equal(snapshot.observedTsMs, undefined);
    assert.equal(calls.includes("/api/fund/summary"), false);
    assert.equal(calls.filter((path) => path === "/health").length, 1);
  } finally {
    globalThis.fetch = previous;
  }
});

test("activity normalization consumes a supplied fund observation without fetching", () => {
  const activity = normalizeActivityFeed({
    ledger: {
      transactions: [{
        transaction_id: "tx-2",
        tx_hash: "0xdef",
        settlement_verified: true,
      }],
    },
  });
  assert.equal(activity.transactions.length, 1);
  assert.equal(activity.liveTrades.length, 0);
  assert.equal(activity.transactions[0].transactionId, "tx-2");
});

test("primary canonical screens consume the shared Command Center provider, not independent feed hooks", () => {
  const screens = [
    "src/screens/CanonicalOpportunitiesScreen.tsx",
    "src/screens/CanonicalOmarScreen.tsx",
    "src/screens/CanonicalActivityScreen.tsx",
  ];
  for (const screen of screens) {
    const source = readFileSync(screen, "utf8");
    assert.match(source, /useCommandCenter/);
    assert.doesNotMatch(source, /useCanonicalFeed/);
  }
  const provider = readFileSync("src/commandCenter/useCommandCenter.ts", "utf8");
  assert.match(provider, /canonicalSnapshot/);
  assert.match(provider, /canonicalReconcilerRef/);
  assert.match(provider, /refreshInFlightRef/);
});

test("backend provider reads fund summary once and shares that observation with the canonical feed", () => {
  const source = readFileSync("src/commandCenter/provider.ts", "utf8");
  assert.equal((source.match(/canonicalFundSummary\(baseUrl, adminKey\)/g) ?? []).length, 1);
  assert.match(source, /currentFundSummaryRaw/);
  assert.match(source, /getCanonicalSystemSnapshot\(baseUrl, adminKey, currentFundSummaryRaw\)/);
});

test("runtime health does not invent an observation timestamp when the backend omits it", () => {
  const health = normalizeRuntimeHealth({ ok: true });
  assert.equal(health.ok, true);
  assert.equal(health.observedTsMs, undefined);
});

test("capital truth preserves backend observation time, age and freshness reasons", () => {
  const capital = normalizeCapitalTruth({
    health: {
      capitalTruthStatus: "ok",
      capitalTruthObservedTsMs: 1_700_000_000_000,
      capitalTruthAgeMs: 42_000,
      capitalTruthLedgerLastTsMs: 1_699_999_958_000,
      capitalTruthFreshnessClass: "current",
      capitalTruthFreshnessReasonCodes: [],
      capitalTruthReasonCodes: [],
    },
  });
  assert.equal(capital.observedTsMs, 1_700_000_000_000);
  assert.equal(capital.ageMs, 42_000);
  assert.equal(capital.ledgerLastTsMs, 1_699_999_958_000);
  assert.equal(capital.backendFreshnessClass, "current");
  assert.equal(capital.freshnessClass, "fresh");
  assert.deepEqual(capital.freshnessReasonCodes, []);
});

test("backend freshness classes map conservatively to the mobile four-state contract", () => {
  assert.equal(normalizeBackendFreshness("current"), "fresh");
  assert.equal(normalizeBackendFreshness("recent"), "degraded");
  assert.equal(normalizeBackendFreshness("aging"), "degraded");
  assert.equal(normalizeBackendFreshness("stale"), "stale");
  assert.equal(normalizeBackendFreshness("unknown"), "unavailable");
  assert.equal(normalizeBackendFreshness("unavailable"), "unavailable");
  assert.equal(normalizeBackendFreshness(undefined), "unavailable");
  assert.equal(combineDataFreshness("fresh", "degraded"), "degraded");
  assert.equal(combineDataFreshness("fresh", "stale"), "stale");
  assert.equal(combineDataFreshness("fresh", "unavailable"), "unavailable");
  assert.equal(combineDataFreshness(), "unavailable");
});

test("MEV state normalization preserves pending telemetry and millisecond observation time", () => {
  const mev = normalizeMevState({
    ok: true,
    enabled: true,
    mode: "defensive",
    connected: true,
    pending_count: 1,
    sandwich_risk_p50: 0.12,
    sandwich_risk_p90: 0.44,
    high_risk_ratio: 0.08,
    last_update_ts: 1_700_000_000.125,
    last_error: "rpc failure https://user:password@rpc.example.test?api_key=secret; alchemy https://eth-mainnet.g.alchemy.com/v2/alchemy-canonical-secret; quicknode wss://example.quiknode.pro/quicknode-canonical-secret",
    ws_url: "wss://user:password@rpc.example.test?token=secret",
    sample_pending: [{
      hash: "0xabc",
      to: "0xrouter",
      from: "0xsender",
      value_wei: "900719925474099312345",
      prio_fee: "30000000000",
      max_fee_per_gas: "45000000000",
      gas: "150000",
      input_0x: "0x1234",
      tags: ["dex", "token"],
      sel: "0x12345678",
    }],
  });
  assert.equal(mev.pendingCount, 1);
  assert.equal(mev.observedTsMs, 1_700_000_000_125);
  assert.equal(mev.samplePending[0].valueWei, "900719925474099312345");
  assert.equal(mev.samplePending[0].priorityFeeWei, "30000000000");
  assert.equal(mev.samplePending[0].maxFeePerGasWei, "45000000000");
  assert.deepEqual(mev.samplePending[0].tags, ["dex", "token"]);
  assert.equal(mev.lastError?.includes("password"), false);
  assert.equal(mev.lastError?.includes("secret"), false);
  assert.equal(mev.lastError?.includes("alchemy-canonical-secret"), false);
  assert.equal(mev.lastError?.includes("quicknode-canonical-secret"), false);
  assert.equal("wsUrl" in mev, false);
});

test("MEV read adapter degrades to unavailable without inventing telemetry", async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error("network_down");
  }) as typeof fetch;
  try {
    const result = await getMevState("https://api.example.test");
    assert.equal(result.status, "unavailable");
    assert.equal(result.reasonCode, "mev_state_read_failed");
    assert.deepEqual(result.samplePending, []);
    assert.equal(result.pendingCount, undefined);
  } finally {
    globalThis.fetch = previous;
  }
});

test("blockspace normalization retains safe backend telemetry while typing observed summary fields", () => {
  const raw = {
    ok: true,
    enabled: true,
    mode: "observe",
    lane: "private",
    summary: { competition_pressure: 0.33, event_density: 12 },
    provider_health: { relay_a: "healthy" },
    api_key: "must-not-escape",
    rpc_url: "https://user:password@rpc.example.test?api_key=secret",
  };
  const blockspace = normalizeBlockspaceState(raw);
  assert.equal(blockspace.ok, true);
  assert.equal(blockspace.lane, "private");
  assert.equal(blockspace.summary?.competitionPressure, 0.33);
  assert.deepEqual(blockspace.raw.provider_health, raw.provider_health);
  assert.equal(blockspace.raw.api_key, undefined);
  assert.equal(blockspace.raw.rpc_url, undefined);
});


test("MEV numeric wei values outside JavaScript safe integer range are not displayed", () => {
  const mev = normalizeMevState({
    ok: true,
    sample_pending: [{
      hash: "0xunsafe",
      value_wei: Number.MAX_SAFE_INTEGER + 1,
    }],
  });
  assert.equal(mev.samplePending[0].valueWei, undefined);
  assert.deepEqual(mev.samplePending[0].precisionWarnings, ["value_wei_precision_or_format_unavailable"]);
});

test("blockspace read adapter preserves unavailable state on read failure", async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error("blockspace_offline");
  }) as typeof fetch;
  try {
    const result = await getBlockspaceState("https://api.example.test");
    assert.equal(result.status, "unavailable");
    assert.equal(result.reasonCode, "blockspace_state_read_failed");
    assert.deepEqual(result.raw, { error: "blockspace_offline" });
  } finally {
    globalThis.fetch = previous;
  }
});

test("opportunity normalization preserves canonical route legs and deterministic simulation evidence", () => {
  const opportunity = normalizeOpportunity({
    id: "opp-42",
    route_id: "route-42",
    route: {
      legs: [{
        dex: "univ3",
        venue: "0x1111111111111111111111111111111111111111",
        pool: "0x2222222222222222222222222222222222222222",
        token_in: "0x3333333333333333333333333333333333333333",
        token_out: "0x4444444444444444444444444444444444444444",
        amount_in: "900719925474099312345",
        quoted_amount_out: "901",
        min_out: "890",
        fee: 3000,
        slippage_reserve: "11",
        data: "0x1234",
      }],
    },
    meta: {
      simulation_evidence: {
        simulation_id: "sim-42",
        deterministic: true,
        fork_block: 123456,
        pre_state_root: "0xpre",
        post_state_root: "0xpost",
        scenario_digest: "sha256:scenario-42",
        scenario_results: [{
          gas_multiplier: 1.1,
          liquidity_multiplier: 0.95,
          oracle_multiplier: 1.0,
          conflict_checked: true,
          reverted: false,
          post_state_root: "0xscenario",
        }],
        economics: {
          simulation_id: "sim-42",
          scenario_digest: "sha256:scenario-42",
          expected_realized_profit_usd: 12.5,
          gross_asset_delta_usd: 15,
          gas_cost_usd: 2,
          borrow_cost_usd: 0.5,
        },
        reverted: false,
      },
      simulation_gate: {
        ok: true,
        reason_code: "simulation_evidence_verified",
        scenario_count: 1,
        expected_realized_profit_usd: 12.5,
      },
    },
  });
  assert.equal(opportunity.routeId, "route-42");
  assert.equal(opportunity.route?.legs.length, 1);
  assert.equal(opportunity.route?.legs[0].amountIn, "900719925474099312345");
  assert.equal(opportunity.route?.legs[0].minOut, "890");
  assert.equal(opportunity.simulationEvidence?.simulationId, "sim-42");
  assert.equal(opportunity.simulationEvidence?.economics?.expectedRealizedProfitUsd, 12.5);
  assert.equal(opportunity.simulationGate?.reasonCode, "simulation_evidence_verified");
});

test("simulation evidence normalization does not treat incomplete evidence as verified", () => {
  const evidence = normalizeSimulationEvidence({
    simulation_id: "sim-partial",
    deterministic: false,
    scenario_results: [{ reverted: true }],
  });
  assert.equal(evidence?.deterministic, false);
  assert.equal(evidence?.scenarioResults?.[0].reverted, true);
  assert.equal(evidence?.preStateRoot, undefined);
});

test("Alpha Marketplace adapter preserves strategy identity and canonical sleeve evidence", async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/api/fund/alpha-marketplace");
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        enabled: true,
        contract: {
          strategyIdentityField: "strategyId",
          decisionIdentityField: "decision_id",
          executionAuthority: "canonical_lifecycle_only",
        },
        items: [{
          submissionId: "submission-1",
          strategyId: "strategy-1",
          title: "Candidate",
          contributor: "research",
          family: "flash_arb",
          thesis: "test thesis",
          origin: "ai",
          parentStrategyIds: ["strategy-parent"],
          generatingEngine: "engine-a",
          agentId: "agent-a",
          expectedEconomics: {
            expected_net_usd: 15.0,
            api_key: "must-not-escape",
            nested: { rpc_url: "https://user:password@rpc.example.test?token=secret", providerEndpoint: "https://eth-mainnet.g.alchemy.com/v2/marketplace-path-secret" },
          },
          evidence: { telemetry_count: 7, realized_pnl_usd: 4.5, private_key: "must-not-escape" },
          reviewState: "approved",
          stage: "sandbox",
          governanceStatus: "approved",
          capitalSleeveStatus: "settled_unfunded",
          createdTs: 1_700_000_000,
          profitSharingPlaceholder: true,
        }],
        sleeveProjection: {
          ok: true,
          reason_code: "ok",
          primeState: { stateReady: true },
          sleeves: {
            "strategy-1": {
              strategyId: "strategy-1",
              capitalSleeveStatus: "settled_unfunded",
              primeCommittedUsd: 0,
              settledCount: 2,
              expectedNetUsd: 10,
              realizedNetUsd: 12,
              expectationErrorUsd: 2,
              verifiedSettlementCount: 2,
              decisionIds: ["decision-1"],
              receiptIds: ["receipt-1"],
            },
          },
        },
      }),
    } as Response;
  }) as typeof fetch;

  try {
    const snapshot = await getAlphaMarketplace("https://api.example.test");
    assert.equal(snapshot.enabled, true);
    assert.equal(snapshot.items[0].strategyId, "strategy-1");
    assert.equal(snapshot.items[0].submissionId, "submission-1");
    assert.notEqual(snapshot.items[0].strategyId, "decision-1");
    assert.equal(snapshot.items[0].expectedEconomics?.api_key, undefined);
    assert.equal((snapshot.items[0].expectedEconomics?.nested as Record<string, unknown>)?.rpc_url, undefined);
    assert.equal((snapshot.items[0].expectedEconomics?.nested as Record<string, unknown>)?.providerEndpoint, "https://eth-mainnet.g.alchemy.com/v2/[redacted]");
    assert.equal(snapshot.items[0].evidence?.private_key, undefined);
    assert.equal(snapshot.sleeveProjection?.sleeves?.["strategy-1"].realizedNetUsd, 12);
    assert.deepEqual(snapshot.sleeveProjection?.sleeves?.["strategy-1"].decisionIds, ["decision-1"]);
  } finally {
    globalThis.fetch = previous;
  }
});

test("Alpha Marketplace read adapter returns unavailable rather than a fabricated empty success", async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error("marketplace_offline");
  }) as typeof fetch;
  try {
    const snapshot = await getAlphaMarketplaceSnapshot("https://api.example.test");
    assert.equal(snapshot.ok, false);
    assert.equal(snapshot.reasonCode, "alpha_marketplace_read_failed");
    assert.deepEqual(snapshot.items, []);
  } finally {
    globalThis.fetch = previous;
  }
});

test("MEV and blockspace adapters validate their existing backend read contracts", async () => {
  const previous = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    const payload = url.pathname === "/api/mev/state"
      ? {
          ok: true,
          enabled: true,
          mode: "defensive",
          connected: true,
          pending_count: 2,
          last_update_ts: 1_700_000_000,
          sample_pending: [],
          summaryContract: {
            truthFamily: "mev_state",
            readModel: "mev_state_projection_v1",
          },
        }
      : {
          ok: true,
          enabled: true,
          lane: "private",
          summary: { competition_pressure: 0.33 },
          summaryContract: {
            truthFamily: "blockspace_state",
            readModel: "blockspace_state_projection_v1",
          },
        };
    return {
      ok: true,
      status: 200,
      json: async () => payload,
    } as Response;
  }) as typeof fetch;
  try {
    const mev = await getMevState("https://api.example.test");
    const blockspace = await getBlockspaceState("https://api.example.test");
    assert.equal(mev.status, undefined);
    assert.equal(mev.pendingCount, 2);
    assert.equal(mev.observedTsMs, 1_700_000_000_000);
    assert.equal(blockspace.status, undefined);
    assert.equal(blockspace.summary?.competitionPressure, 0.33);
    assert.deepEqual(calls.sort(), ["/api/blockspace/state", "/api/mev/state"]);
    assert.equal(CANONICAL_READ_CONTRACTS.mevState.path, "/api/mev/state");
    assert.equal(CANONICAL_READ_CONTRACTS.blockspaceState.path, "/api/blockspace/state");
  } finally {
    globalThis.fetch = previous;
  }
});




test("canonical mobile risk projection never infers live authority from runtime health flags", () => {
  const canonicalSource = readFileSync("src/api/canonical.ts", "utf8");
  const domainSource = readFileSync("src/domain/canonical.ts", "utf8");
  assert.doesNotMatch(canonicalSource, /liveAuthority:\s*Boolean\(health\.autoTrading\s*&&\s*!health\.dryRun\)/);
  assert.doesNotMatch(domainSource, /liveAuthority\?:\s*boolean/);
});


test("Gate 4 shared UI semantics and primary navigation match the approved design contract", () => {
  const tabs = readFileSync("src/navigation/MainTabs.tsx", "utf8");
  const surface = readFileSync("src/components/v2/SurfaceCard.tsx", "utf8");
  const statTile = readFileSync("src/components/v2/StatTile.tsx", "utf8");
  const tracker = readFileSync("src/screens/v2/TrackerScreen.tsx", "utf8");
  const wallet = readFileSync("src/screens/v2/WalletScreen.tsx", "utf8");
  const offRamp = readFileSync("src/screens/cc/OffRampScreen.tsx", "utf8");
  const login = readFileSync("src/screens/v2/LoginScreen.tsx", "utf8");

  const order = Array.from(tabs.matchAll(/<Tab\.Screen name="([^"]+)"/g), (match) => match[1]);
  assert.deepEqual(order, ["Home", "Opportunities", "Capital", "OMAR", "Risk", "Activity"]);
  assert.match(surface, /glow === "none" \?/);
  assert.match(statTile, /theme\.colors\.neutral/);
  assert.match(tracker, /Local session confirmation only; it does not grant backend trading or execution authority/);
  for (const source of [tracker, wallet, offRamp]) {
    assert.doesNotMatch(source, /session\.armed\s*\?\s*"ARMED"/);
    assert.doesNotMatch(source, /Not ARMED/);
  }
  assert.match(login, /local session flag is not backend authorization/i);
});

// Gate 4 regression checks intentionally validate presentation semantics, not authority grants.


test("legacy Home analytics and Tracker consume the shared advisory websocket instead of opening duplicate sockets", () => {
  const dash = readFileSync("src/screens/v2/DashScreen.tsx", "utf8");
  const tracker = readFileSync("src/screens/v2/TrackerScreen.tsx", "utf8");
  assert.match(dash, /useCommandCenter/);
  assert.match(tracker, /useCommandCenter/);
  assert.match(dash, /cc\.realtimeSummary\.value/);
  assert.match(tracker, /cc\.realtimeSummary\.value/);
  assert.doesNotMatch(dash, /VictorSummaryWS|setTimeout/);
  assert.doesNotMatch(tracker, /VictorSummaryWS|WsMessage/);
  assert.match(dash, /cc\.source === "backend" && cc\.snapshot !== null && !cc\.error/);
  assert.doesNotMatch(dash, /setBackendReachable/);

  const topStatusBar = readFileSync("src/components/cc/TopStatusBar.tsx", "utf8");
  const offRamp = readFileSync("src/screens/cc/OffRampScreen.tsx", "utf8");
  assert.match(topStatusBar, />BACKEND<\/Text>/);
  assert.doesNotMatch(topStatusBar, />LIVE<\/Text>/);
  assert.match(offRamp, /live=\{backendReachable\}/);
});


test("Gate 4 primary screens share operator presentation without changing their read-model ownership", () => {
  const screens = [
    "src/screens/cc/HomeCommandScreen.tsx",
    "src/screens/cc/CapitalArchitectureScreen.tsx",
    "src/screens/CanonicalOpportunitiesScreen.tsx",
    "src/screens/CanonicalOmarScreen.tsx",
    "src/screens/cc/DefensiveLayerScreen.tsx",
    "src/screens/CanonicalActivityScreen.tsx",
  ];
  for (const path of screens) {
    const source = readFileSync(path, "utf8");
    assert.match(source, /OperatorScreenHeader/, `${path} must use the shared operator header`);
  }
  const header = readFileSync("src/components/v2/OperatorPrimitives.tsx", "utf8");
  const opportunities = readFileSync("src/screens/CanonicalOpportunitiesScreen.tsx", "utf8");
  assert.match(header, /props\.freshness/);
  assert.match(header, /props\.loading/);
  assert.match(header, /props\.error/);
  assert.match(header, /READ FAILED/);
  assert.match(header, /SYNCING/);
  assert.match(header, /sanitizeDiagnosticText\(props\.error\)/);
  assert.match(header, /accessibilityRole="alert"/);
  assert.match(opportunities, /Expected gross · USD/);
  assert.match(opportunities, /Expected net · USD/);
  assert.match(opportunities, /usd\(opp\.expectedGrossProfitUsd\)/);
  assert.match(opportunities, /usd\(opp\.expectedNetProfitUsd\)/);
});

test("canonical Activity never displays realized PnL before settlement verification", () => {
  const activity = readFileSync("src/screens/CanonicalActivityScreen.tsx", "utf8");
  assert.match(activity, /trade\.settlementVerified === true \? trade\.signedPnlUsd \?\? trade\.realizedNetProfitUsd : undefined/);
  assert.match(activity, /NOT SETTLEMENT VERIFIED/);
  assert.doesNotMatch(activity, /const pnl = trade\.signedPnlUsd \?\? trade\.realizedNetProfitUsd/);
});


test("capital controls and arb surfaces disclose backend synchronization and authority boundaries", () => {
  const setup = readFileSync("src/screens/v2/SetupScreen.tsx", "utf8");
  assert.match(setup, /guardedSetSettings\(url, \{ gas_mode: gasMode \}/);
  assert.match(setup, /gasPresets\(url, key\)/);
  assert.match(setup, /gas_mode_sync_mismatch/);
  assert.match(setup, /Autonomous execution authority/);
  assert.doesNotMatch(setup, /ToggleLine title="Auto trading"/);

  const home = readFileSync("src/screens/cc/HomeCommandScreen.tsx", "utf8");
  assert.match(home, /guardedSetWealthGoal/);
  assert.match(home, /aggressivenessCap/);
  assert.match(home, /setAggressionMode/);
  assert.match(home, /authoritative backend snapshot refreshed/);

  const governance = readFileSync("src/screens/cc/GovernanceRulesScreen.tsx", "utf8");
  assert.match(governance, /forceGasMode/);
  assert.match(governance, /aggressionMode/);
  assert.match(governance, /await cc\.refresh\(\)/);

  const opportunities = readFileSync("src/screens/CanonicalOpportunitiesScreen.tsx", "utf8");
  assert.match(opportunities, /<FlatList/);
  assert.match(opportunities, /initialNumToRender=\{8\}/);
  assert.match(opportunities, /NOT A BUNDLE\/RELAY EVENT STREAM/);
  assert.match(opportunities, /canonical promotion, engine registration/);
  assert.match(opportunities, /Flash-loan provider/);
  assert.ok(opportunities.indexOf('Expected net · USD') < opportunities.indexOf('Expected gross · USD'));

  const marketplace = readFileSync("src/screens/AlphaMarketplaceScreen.tsx", "utf8");
  assert.match(marketplace, /Read-only operator surface/);
  assert.match(marketplace, /canonicalPromotionAuthority/);
  assert.match(marketplace, /executionAuthority/);
  assert.match(marketplace, /no direct marketplace-to-Auto candidate ingestion/i);

  const mev = readFileSync("src/screens/MevIntelligenceScreen.tsx", "utf8");
  assert.match(mev, /useCommandCenter/);
  assert.match(mev, /selectMevData\(cc\.canonicalSnapshot\)/);
  assert.match(mev, /flash\[_-\]\?arb/);
  assert.match(mev, /flash\[_-\]\?loan/);
  assert.match(mev, /MEV \/ flash-arbitrage candidate path/);
  assert.match(mev, /capital, governance, live authority and execution remain backend-owned/);
});
