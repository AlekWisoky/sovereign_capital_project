import { apiGet } from './client';
import { getAlphaMarketplace } from './alphaMarketplace';
import {
  canonicalBlockspaceState,
  canonicalCommandCenterSnapshot,
  canonicalFundSummary,
  canonicalMevState,
  canonicalSpreadOpportunities,
  canonicalWealthGoal,
  canonicalXaiDecision,
  canonicalXaiLatest,
} from './canonicalContracts';
import type {
  ActivityFeed,
  AlphaMarketplaceSnapshot,
  BlockspaceState,
  CapitalTruth,
  CanonicalRoute,
  CanonicalSystemSnapshot,
  DecisionSnapshot,
  InternalPrime,
  LiveTrade,
  MevPendingTransaction,
  MevState,
  OmarState,
  Opportunity,
  RiskState,
  RouteLeg,
  RuntimeHealth,
  SimulationEconomics,
  SimulationEvidence,
  SimulationGate,
  SimulationScenarioResult,
  TransactionRecord,
  WealthGoal,
} from '../domain/canonical';
import { combineDataFreshness, normalizeBackendFreshness } from '../domain/canonical';

const record = (value: unknown): Record<string, any> => (value && typeof value === 'object' ? value as Record<string, any> : {});
const num = (value: unknown): number | undefined => {
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
};
const text = (value: unknown): string | undefined => value === undefined || value === null ? undefined : String(value);
const bool = (value: unknown): boolean | undefined => typeof value === 'boolean' ? value : undefined;

function exactIntegerText(value: unknown): string | undefined {
  if (typeof value === "string") return /^\d+$/.test(value) ? value : undefined;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
  return undefined;
}

const SENSITIVE_TELEMETRY_KEY = /(?:api[_-]?key|admin[_-]?key|private[_-]?key|access[_-]?token|refresh[_-]?token|authorization|password|credential|secret|rpc[_-]?url|ws[_-]?url|websocket[_-]?url)/i;

function sanitizeDiagnosticText(value: unknown): string | undefined {
  if (typeof value !== "string" || !value) return undefined;
  return value
    .replace(/((?:https?|wss?):\/\/)[^\s/@:]+:[^\s/@]+@/gi, "$1[redacted]@")
    .replace(/([?&](?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password)=)[^&\s]*/gi, "$1[redacted]");
}

function sanitizeTelemetryValue(value: unknown, key = ""): unknown {
  if (SENSITIVE_TELEMETRY_KEY.test(key)) return undefined;
  if (Array.isArray(value)) return value.map((item) => sanitizeTelemetryValue(item));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([childKey]) => !SENSITIVE_TELEMETRY_KEY.test(childKey))
        .map(([childKey, childValue]) => [childKey, sanitizeTelemetryValue(childValue, childKey)]),
    );
  }
  if (typeof value === "string") return sanitizeDiagnosticText(value) ?? "";
  return value;
}

function sanitizeTelemetryRecord(value: Record<string, any>): Readonly<Record<string, unknown>> {
  return sanitizeTelemetryValue(value) as Readonly<Record<string, unknown>>;
}

function lineage(raw: Record<string, any>) {
  return {
    decisionId: text(raw.decision_id ?? raw.decisionId),
    correlationId: text(raw.correlation_id ?? raw.correlationId),
    executionId: text(raw.execution_id ?? raw.executionId),
    receiptId: text(raw.receipt_id ?? raw.receiptId),
    outcomeId: text(raw.outcome_id ?? raw.outcomeId),
    sizingId: text(raw.sizing_id ?? raw.sizingId),
    opportunityId: text(raw.opportunity_id ?? raw.opportunityId ?? raw.id),
    routeId: text(raw.route_id ?? raw.routeId),
    action: text(raw.action),
  };
}

export function normalizeRuntimeHealth(raw: unknown): RuntimeHealth {
  const r = record(raw);
  return {
    ok: bool(r.ok),
    status: text(r.status),
    reasonCode: text(r.reason_code ?? r.reasonCode),
    deploymentMode: text(r.deployment_mode ?? r.deploymentMode ?? r.mode),
    autoTrading: bool(r.auto_trading ?? r.autoTrading),
    dryRun: bool(r.dry_run ?? r.dryRun),
    sendMode: text(r.send_mode ?? r.sendMode),
    version: text(r.version),
    commitSha: text(r.commit_sha ?? r.commitSha ?? r.sha),
    observedTsMs: num(r.observed_ts_ms ?? r.observedTsMs),
  };
}

export function normalizeCapitalTruth(raw: unknown): CapitalTruth {
  const r = record(raw);
  const health = record(r.health);
  const nested = record(r.capitalTruth ?? r.capital_truth ?? r.health ?? r.summary);
  const backendFreshnessClass = text(
    nested.capitalTruthFreshnessClass
      ?? nested.capital_truth_freshness_class
      ?? health.capitalTruthFreshnessClass
      ?? health.capital_truth_freshness_class
      ?? nested.freshness_class
      ?? nested.freshnessClass,
  );
  const reasonCodesRaw = nested.capitalTruthReasonCodes
    ?? nested.capital_truth_reason_codes
    ?? health.capitalTruthReasonCodes
    ?? health.capital_truth_reason_codes;
  const freshnessReasonCodesRaw = nested.capitalTruthFreshnessReasonCodes
    ?? nested.capital_truth_freshness_reason_codes
    ?? health.capitalTruthFreshnessReasonCodes
    ?? health.capital_truth_freshness_reason_codes;
  const observedTsMs = num(
    nested.capitalTruthObservedTsMs
      ?? nested.capital_truth_observed_ts_ms
      ?? health.capitalTruthObservedTsMs
      ?? health.capital_truth_observed_ts_ms,
  );
  const ageMs = num(
    nested.capitalTruthAgeMs
      ?? nested.capital_truth_age_ms
      ?? health.capitalTruthAgeMs
      ?? health.capital_truth_age_ms,
  );
  const ledgerLastTsMs = num(
    nested.capitalTruthLedgerLastTsMs
      ?? nested.capital_truth_ledger_last_ts_ms
      ?? health.capitalTruthLedgerLastTsMs
      ?? health.capital_truth_ledger_last_ts_ms,
  );
  return {
    ok: bool(nested.ok ?? r.ok),
    status: text(nested.capitalTruthStatus ?? nested.capital_truth_status ?? health.capitalTruthStatus ?? health.capital_truth_status ?? nested.status ?? r.status),
    reasonCode: text(nested.reason_code ?? nested.reasonCode ?? r.reason_code ?? r.reasonCode),
    reasonCodes: Array.isArray(reasonCodesRaw) ? reasonCodesRaw.map(String) : undefined,
    freshnessClass: normalizeBackendFreshness(backendFreshnessClass),
    backendFreshnessClass,
    freshnessReasonCodes: Array.isArray(freshnessReasonCodesRaw) ? freshnessReasonCodesRaw.map(String) : undefined,
    reliabilityClass: text(nested.capitalTruthReliabilityClass ?? nested.capital_truth_reliability_class ?? health.capitalTruthReliabilityClass ?? health.capital_truth_reliability_class ?? nested.reliability_class ?? nested.reliabilityClass),
    availableCapitalUsd: num(nested.available_capital_usd ?? nested.availableCapitalUsd),
    settledCapitalUsd: num(nested.settled_capital_usd ?? nested.settledCapitalUsd),
    realizedPnlUsd: num(nested.realized_pnl_usd ?? nested.realizedPnlUsd),
    reinvestableProfitUsd: num(nested.reinvestable_profit_usd ?? nested.reinvestableProfitUsd),
    observedTsMs,
    ageMs,
    ledgerLastTsMs,
    updatedTsMs: num(nested.updated_ts_ms ?? nested.updatedTsMs) ?? observedTsMs,
  };
}

function normalizeRouteLeg(raw: unknown): RouteLeg {
  const leg = record(raw);
  return {
    dex: text(leg.dex),
    venue: text(leg.venue),
    pool: text(leg.pool),
    tokenIn: text(leg.token_in ?? leg.tokenIn),
    tokenOut: text(leg.token_out ?? leg.tokenOut),
    amountIn: exactIntegerText(leg.amount_in ?? leg.amountIn),
    quotedAmountOut: exactIntegerText(leg.quoted_amount_out ?? leg.quotedAmountOut),
    minOut: exactIntegerText(leg.min_out ?? leg.minOut),
    fee: num(leg.fee),
    slippageReserve: exactIntegerText(leg.slippage_reserve ?? leg.slippageReserve),
    data: text(leg.data ?? leg.aux),
  };
}

export function normalizeRoute(raw: unknown): CanonicalRoute | undefined {
  const route = record(raw);
  if (!Array.isArray(route.legs)) return undefined;
  return {
    routeId: text(route.route_id ?? route.routeId),
    legs: route.legs.map(normalizeRouteLeg),
  };
}

function normalizeSimulationEconomics(raw: unknown): SimulationEconomics | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const economics = record(raw);
  return {
    simulationId: text(economics.simulation_id ?? economics.simulationId),
    scenarioDigest: text(economics.scenario_digest ?? economics.scenarioDigest),
    expectedRealizedProfitUsd: num(economics.expected_realized_profit_usd ?? economics.expectedRealizedProfitUsd),
    grossAssetDeltaUsd: num(economics.gross_asset_delta_usd ?? economics.grossAssetDeltaUsd),
    gasCostUsd: num(economics.gas_cost_usd ?? economics.gasCostUsd),
    borrowCostUsd: num(economics.borrow_cost_usd ?? economics.borrowCostUsd),
  };
}

function normalizeSimulationScenario(raw: unknown): SimulationScenarioResult {
  const scenario = record(raw);
  return {
    gasMultiplier: num(scenario.gas_multiplier ?? scenario.gasMultiplier),
    liquidityMultiplier: num(scenario.liquidity_multiplier ?? scenario.liquidityMultiplier),
    oracleMultiplier: num(scenario.oracle_multiplier ?? scenario.oracleMultiplier),
    conflictChecked: bool(scenario.conflict_checked ?? scenario.conflictChecked),
    reverted: bool(scenario.reverted),
    postStateRoot: text(scenario.post_state_root ?? scenario.postStateRoot),
    economics: normalizeSimulationEconomics(scenario.economics),
  };
}

export function normalizeSimulationEvidence(raw: unknown): SimulationEvidence | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const evidence = record(raw);
  return {
    simulationId: text(evidence.simulation_id ?? evidence.simulationId),
    deterministic: bool(evidence.deterministic),
    forkBlock: num(evidence.fork_block ?? evidence.forkBlock),
    preStateRoot: text(evidence.pre_state_root ?? evidence.preStateRoot),
    postStateRoot: text(evidence.post_state_root ?? evidence.postStateRoot),
    scenarioDigest: text(evidence.scenario_digest ?? evidence.scenarioDigest),
    scenarioResults: Array.isArray(evidence.scenario_results ?? evidence.scenarioResults)
      ? (evidence.scenario_results ?? evidence.scenarioResults).map(normalizeSimulationScenario)
      : undefined,
    economics: normalizeSimulationEconomics(evidence.economics),
    reverted: bool(evidence.reverted),
  };
}

function normalizeSimulationGate(raw: unknown): SimulationGate | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const gate = record(raw);
  return {
    ok: bool(gate.ok),
    reasonCode: text(gate.reason_code ?? gate.reasonCode),
    scenarioCount: num(gate.scenario_count ?? gate.scenarioCount),
    expectedRealizedProfitUsd: num(gate.expected_realized_profit_usd ?? gate.expectedRealizedProfitUsd),
  };
}

export function normalizeOpportunity(raw: unknown): Opportunity {
  const r = record(raw);
  const meta = record(r.meta);
  const route = normalizeRoute(r.route);
  const simulationEvidence = normalizeSimulationEvidence(
    meta.simulation_evidence ?? meta.simulationEvidence ?? r.simulation_evidence ?? r.simulationEvidence,
  );
  const simulationGate = normalizeSimulationGate(
    meta.simulation_gate ?? meta.simulationGate ?? r.simulation_gate ?? r.simulationGate,
  );
  return {
    ...lineage(r),
    id: text(r.id ?? r.opportunity_id ?? r.opportunityId),
    title: text(r.title ?? r.name),
    family: text(r.family),
    strategyFamily: text(r.strategy_family ?? r.strategyFamily),
    routeId: text(r.route_id ?? r.routeId ?? route?.routeId),
    route,
    simulationEvidence,
    simulationGate,
    expectedGrossProfitUsd: num(r.expected_gross_profit_usd ?? r.expectedGrossProfitUsd ?? r.gross_profit_usd),
    expectedNetProfitUsd: num(r.expected_net_profit_usd ?? r.expectedNetProfitUsd ?? r.net_profit_usd),
    expectedRoiPct: num(r.expected_roi_pct ?? r.expectedRoiPct ?? r.roi_pct),
    requiredCapitalUsd: num(r.required_capital_usd ?? r.requiredCapitalUsd),
    confidence: num(r.confidence),
    pSuccess: num(r.p_success ?? r.pSuccess),
    marginRatio: num(r.margin_ratio ?? r.marginRatio),
    gasRatio: num(r.gas_ratio ?? r.gasRatio),
    mode: text(r.mode),
    lifecycle: text(r.lifecycle ?? r.stage),
    admitted: bool(r.admitted),
    blocked: bool(r.blocked),
    reasonCodes: Array.isArray(r.reason_codes ?? r.reasonCodes) ? (r.reason_codes ?? r.reasonCodes).map(String) : undefined,
  };
}

function normalizeMevPendingTransaction(raw: unknown): MevPendingTransaction {
  const tx = record(raw);
  const warnings: string[] = [];
  const integerField = (value: unknown, field: string): string | undefined => {
    if (value === undefined || value === null || value === "") return undefined;
    const normalized = exactIntegerText(value);
    if (normalized === undefined) warnings.push(`${field}_precision_or_format_unavailable`);
    return normalized;
  };
  return {
    hash: text(tx.hash ?? tx.tx_hash),
    to: text(tx.to),
    from: text(tx.from),
    valueWei: integerField(tx.value_wei ?? tx.valueWei, "value_wei"),
    priorityFeeWei: integerField(tx.prio_fee ?? tx.max_priority_fee_per_gas ?? tx.priorityFeeWei, "priority_fee_wei"),
    maxFeePerGasWei: integerField(tx.max_fee_per_gas ?? tx.maxFeePerGasWei, "max_fee_per_gas"),
    gas: integerField(tx.gas, "gas"),
    input: text(tx.input_0x ?? tx.input),
    tags: Array.isArray(tx.tags) ? tx.tags.map(String) : undefined,
    selector: text(tx.sel ?? tx.selector),
    precisionWarnings: warnings.length ? warnings : undefined,
  };
}

export function normalizeMevState(raw: unknown): MevState {
  const state = record(raw);
  const updateSeconds = num(state.last_update_ts ?? state.lastUpdateTs);
  return {
    ok: bool(state.ok),
    status: text(state.status),
    reasonCode: text(state.reason_code ?? state.reasonCode),
    enabled: bool(state.enabled),
    mode: text(state.mode),
    connected: bool(state.connected),
    pendingCount: num(state.pending_count ?? state.pendingCount),
    lastError: sanitizeDiagnosticText(state.last_error ?? state.lastError),
    sandwichRiskP50: num(state.sandwich_risk_p50 ?? state.sandwichRiskP50),
    sandwichRiskP90: num(state.sandwich_risk_p90 ?? state.sandwichRiskP90),
    highRiskRatio: num(state.high_risk_ratio ?? state.highRiskRatio),
    observedTsMs: updateSeconds === undefined ? undefined : updateSeconds * 1000,
    samplePending: Array.isArray(state.sample_pending ?? state.samplePending)
      ? (state.sample_pending ?? state.samplePending).map(normalizeMevPendingTransaction)
      : [],
  };
}

export function normalizeBlockspaceState(raw: unknown): BlockspaceState {
  const state = record(raw);
  const summary = record(state.summary);
  const normalizedSummary = state.summary && typeof state.summary === "object"
    ? {
        ...summary,
        competitionPressure: num(summary.competition_pressure ?? summary.competitionPressure),
      }
    : undefined;
  return {
    ok: bool(state.ok),
    status: text(state.status),
    reasonCode: text(state.reason_code ?? state.reasonCode),
    enabled: bool(state.enabled),
    mode: text(state.mode),
    lane: text(state.lane),
    summary: normalizedSummary,
    observedTsMs: num(state.observed_ts_ms ?? state.observedTsMs),
    raw: sanitizeTelemetryRecord(state),
  };
}

export function normalizeTransaction(raw: unknown): TransactionRecord {
  const r = record(raw);
  const economics = record(r.economics ?? r.settlement ?? r.outcome);
  return {
    ...lineage(r),
    transactionId: text(r.transaction_id ?? r.transactionId ?? r.id),
    txHash: text(r.tx_hash ?? r.txHash ?? r.hash),
    receiptId: text(r.receipt_id ?? r.receiptId),
    status: typeof (r.status ?? economics.status) === 'number' ? Number(r.status ?? economics.status) : text(r.status ?? economics.status),
    timestampMs: num(r.timestamp_ms ?? r.timestampMs ?? r.ts_ms ?? (Number(r.ts) * 1000)),
    chain: text(r.chain),
    provider: text(r.provider ?? r.venue ?? r.endpoint ?? r.relay),
    route: text(r.route ?? r.route_id ?? r.routeId),
    family: text(r.family ?? r.strategy_family ?? r.strategyFamily),
    amountInUsd: num(r.amount_in_usd ?? r.amountInUsd ?? economics.amount_in_usd),
    gasCostUsd: num(r.gas_cost_usd ?? r.gasCostUsd ?? economics.gas_cost_usd),
    borrowCostUsd: num(r.borrow_cost_usd ?? r.borrowCostUsd ?? economics.borrow_cost_usd),
    realizedNetProfitUsd: num(r.realized_net_profit_usd ?? r.realizedNetProfitUsd ?? r.net_realized_usd ?? economics.net_realized_usd),
    signedPnlUsd: num(r.signed_pnl_usd ?? r.signedPnlUsd ?? economics.signed_pnl_usd),
    success: bool(r.success),
    settlementVerified: bool(r.settlement_verified ?? r.settlementVerified ?? economics.settlement_verified),
  };
}

function liveState(tx: TransactionRecord): LiveTrade['state'] {
  const status = String(tx.status ?? '').toLowerCase();
  if (tx.settlementVerified) return 'settled';
  if (status.includes('fail') || tx.success === false) return 'failed';
  if (status.includes('confirm') || status === '1') return 'confirmed';
  if (status.includes('submit') || status.includes('pending')) return 'submitted';
  return 'unknown';
}

export async function getCommandCenterSnapshot(baseUrl: string, adminKey?: string): Promise<Record<string, any>> {
  return record(await canonicalCommandCenterSnapshot(baseUrl, adminKey));
}

export async function getRuntimeHealth(baseUrl: string): Promise<RuntimeHealth> {
  return normalizeRuntimeHealth(await apiGet(baseUrl, '/health'));
}

export async function getFundSummary(baseUrl: string, adminKey?: string): Promise<Record<string, any>> {
  return record(await canonicalFundSummary(baseUrl, adminKey));
}

export async function getSpreadOpportunities(baseUrl: string, adminKey?: string): Promise<Opportunity[]> {
  const raw = record(await canonicalSpreadOpportunities(baseUrl, adminKey));
  const rows = Array.isArray(raw.opps) ? raw.opps : Array.isArray(raw.items) ? raw.items : [];
  return rows.map(normalizeOpportunity);
}

export async function getXaiLatest(baseUrl: string, limit = 20, adminKey?: string): Promise<DecisionSnapshot[]> {
  const raw = await canonicalXaiLatest(baseUrl, limit, adminKey);
  const rows = Array.isArray(raw.items) ? raw.items : [];
  return rows.map((row) => ({ ...lineage(record(row)), ...record(row) })) as DecisionSnapshot[];
}

export async function getXaiDecision(baseUrl: string, decisionId: string, adminKey?: string): Promise<DecisionSnapshot> {
  const raw = await canonicalXaiDecision(baseUrl, decisionId, adminKey);
  const r = record(raw.item ?? raw);
  const lifecycle = record(r.lifecycle);
  const admission = record(lifecycle.admission);
  const sizing = record(lifecycle.sizing);
  const execution = record(lifecycle.execution);
  const receipt = record(lifecycle.receipt);
  const settlement = record(lifecycle.settlement);
  const learning = record(lifecycle.learning);
  return {
    ...lineage(r),
    expectedNetProfitUsd: num(r.expected_net_profit_usd ?? r.expectedNetProfitUsd ?? r.expected_net),
    expectedRoiPct: num(r.expected_roi_pct ?? r.expectedRoiPct),
    requiredCapitalUsd: num(r.required_capital_usd ?? r.requiredCapitalUsd),
    proposedBorrowAmount: text(r.proposed_borrow_amount ?? r.proposedBorrowAmount ?? r.borrow_amount),
    borrowMult: num(r.borrow_mult ?? r.borrowMult),
    sizeMult: num(r.size_mult ?? r.sizeMult),
    pSuccess: num(r.p_success ?? r.pSuccess),
    action: text(r.action),
    strategyFamily: text(r.strategy_family ?? r.strategyFamily ?? r.family),
    governanceAllowed: bool(r.governance_allowed ?? r.governanceAllowed),
    admissionAllowed: bool(r.admission_allowed ?? r.admissionAllowed),
    admissionReasonCodes: Array.isArray(r.admission_reason_codes ?? r.admissionReasonCodes) ? (r.admission_reason_codes ?? r.admissionReasonCodes).map(String) : undefined,
    settlementVerified: bool(r.settlement_verified ?? r.settlementVerified),
    realizedNetProfitUsd: num(r.realized_net_profit_usd ?? r.realizedNetProfitUsd ?? r.realized_net),
    expectationErrorUsd: num(r.expectation_error_usd ?? r.expectationErrorUsd ?? r.expectation_error),
    learningRecorded: bool(r.learning_recorded ?? r.learningRecorded ?? r.learned),
    lifecycle: {
      decision: {
        decisionId: text(r.decision_id ?? r.decisionId),
      },
      admission: {
        allowed: bool(admission.allowed ?? r.admission_allowed ?? r.admissionAllowed),
        reasonCodes: Array.isArray(admission.reason_codes ?? admission.reasonCodes ?? r.admission_reason_codes ?? r.admissionReasonCodes)
          ? (admission.reason_codes ?? admission.reasonCodes ?? r.admission_reason_codes ?? r.admissionReasonCodes).map(String)
          : undefined,
      },
      sizing: {
        sizingId: text(sizing.sizing_id ?? sizing.sizingId ?? r.sizing_id ?? r.sizingId),
        requiredCapitalUsd: num(sizing.required_capital_usd ?? sizing.requiredCapitalUsd ?? r.required_capital_usd ?? r.requiredCapitalUsd),
        proposedBorrowAmount: text(sizing.proposed_borrow_amount ?? sizing.proposedBorrowAmount ?? r.proposed_borrow_amount ?? r.proposedBorrowAmount ?? r.borrow_amount),
        borrowMult: num(sizing.borrow_mult ?? sizing.borrowMult ?? r.borrow_mult ?? r.borrowMult),
        sizeMult: num(sizing.size_mult ?? sizing.sizeMult ?? r.size_mult ?? r.sizeMult),
      },
      execution: {
        executionId: text(execution.execution_id ?? execution.executionId ?? r.execution_id ?? r.executionId),
      },
      receipt: {
        receiptId: text(receipt.receipt_id ?? receipt.receiptId ?? r.receipt_id ?? r.receiptId),
        txHash: text(receipt.tx_hash ?? receipt.txHash ?? r.tx_hash ?? r.txHash),
      },
      settlement: {
        outcomeId: text(settlement.outcome_id ?? settlement.outcomeId ?? r.outcome_id ?? r.outcomeId),
        verified: bool(settlement.verified ?? settlement.settlement_verified ?? settlement.settlementVerified ?? r.settlement_verified ?? r.settlementVerified),
        realizedNetProfitUsd: num(settlement.realized_net_profit_usd ?? settlement.realizedNetProfitUsd ?? r.realized_net_profit_usd ?? r.realizedNetProfitUsd ?? r.realized_net),
      },
      learning: {
        recorded: bool(learning.recorded ?? learning.learning_recorded ?? learning.learningRecorded ?? r.learning_recorded ?? r.learningRecorded ?? r.learned),
        expectationErrorUsd: num(learning.expectation_error_usd ?? learning.expectationErrorUsd ?? r.expectation_error_usd ?? r.expectationErrorUsd ?? r.expectation_error),
      },
    },
  };
}

export function normalizeActivityFeed(fundPayload: unknown, limit = 50): ActivityFeed {
  const fund = record(fundPayload);
  const ledger = record(fund.ledger);
  const rows = Array.isArray(ledger.transactions) ? ledger.transactions : Array.isArray(ledger.tail) ? ledger.tail : [];
  const transactions = rows.slice(-limit).reverse().map(normalizeTransaction);
  return {
    transactions,
    liveTrades: transactions
      .filter((tx) => !tx.settlementVerified && tx.txHash)
      .map((tx) => ({ ...tx, state: liveState(tx) })),
    decisions: [],
  };
}

export async function getActivityFeed(baseUrl: string, adminKey?: string, limit = 50): Promise<ActivityFeed> {
  return normalizeActivityFeed(await getFundSummary(baseUrl, adminKey), limit);
}

export async function getMevState(baseUrl: string, adminKey?: string): Promise<MevState> {
  try {
    return normalizeMevState(await canonicalMevState(baseUrl, adminKey));
  } catch (error: unknown) {
    return {
      ok: false,
      status: "unavailable",
      reasonCode: "mev_state_read_failed",
      lastError: sanitizeDiagnosticText(error instanceof Error ? error.message : String(error)),
      samplePending: [],
    };
  }
}

export async function getBlockspaceState(baseUrl: string, adminKey?: string): Promise<BlockspaceState> {
  try {
    return normalizeBlockspaceState(await canonicalBlockspaceState(baseUrl, adminKey));
  } catch (error: unknown) {
    return {
      ok: false,
      status: "unavailable",
      reasonCode: "blockspace_state_read_failed",
      raw: sanitizeTelemetryRecord({
        error: error instanceof Error ? error.message : String(error),
      }),
    };
  }
}

export async function getAlphaMarketplaceSnapshot(
  baseUrl: string,
  adminKey?: string,
): Promise<AlphaMarketplaceSnapshot> {
  try {
    return await getAlphaMarketplace(baseUrl, adminKey);
  } catch (error: unknown) {
    return {
      ok: false,
      reasonCode: "alpha_marketplace_read_failed",
      items: [],
    };
  }
}

export async function getCanonicalSystemSnapshot(
  baseUrl: string,
  adminKey?: string,
  fundSummaryOverride?: Record<string, any>,
): Promise<CanonicalSystemSnapshot> {
  const [health, fund, opportunities, decisions, mev, blockspace, alphaMarketplace] = await Promise.all([
    getRuntimeHealth(baseUrl),
    fundSummaryOverride !== undefined ? Promise.resolve(record(fundSummaryOverride)) : getFundSummary(baseUrl, adminKey),
    getSpreadOpportunities(baseUrl, adminKey),
    getXaiLatest(baseUrl, 20, adminKey),
    getMevState(baseUrl, adminKey),
    getBlockspaceState(baseUrl, adminKey),
    getAlphaMarketplaceSnapshot(baseUrl, adminKey),
  ]);
  const capital = normalizeCapitalTruth(fund);
  const summary = record(fund.summary ?? fund);
  const internalPrimeRaw = record(fund.internalPrime ?? fund.internal_prime);
  const goalRaw = record(await canonicalWealthGoal(baseUrl, adminKey));
  const goal = record(goalRaw.goal ?? goalRaw);
  const activity = normalizeActivityFeed(fund);
  const observedTsMs = capital.observedTsMs ?? health.observedTsMs;
  const sourceFreshness = capital.freshnessClass ?? "unavailable";
  const freshness = health.ok === false
    ? "unavailable"
    : capital.status && capital.status.toLowerCase() !== "ok"
      ? combineDataFreshness(sourceFreshness, "degraded")
      : sourceFreshness;
  return {
    health,
    capital,
    internalPrime: {
      stateReady: bool(internalPrimeRaw.stateReady),
      status: text(internalPrimeRaw.status),
      reasonCodes: Array.isArray(internalPrimeRaw.reasonCodes ?? internalPrimeRaw.reason_codes) ? (internalPrimeRaw.reasonCodes ?? internalPrimeRaw.reason_codes).map(String) : undefined,
      allocatedCapitalUsd: num(internalPrimeRaw.allocatedCapitalUsd ?? internalPrimeRaw.allocated_capital_usd),
      availableCapitalUsd: num(internalPrimeRaw.availableCapitalUsd ?? internalPrimeRaw.available_capital_usd),
      reservedCapitalUsd: num(internalPrimeRaw.reservedCapitalUsd ?? internalPrimeRaw.reserved_capital_usd),
      deployedCapitalUsd: num(internalPrimeRaw.deployedCapitalUsd ?? internalPrimeRaw.deployed_capital_usd),
      updatedTsMs: num(internalPrimeRaw.updatedTsMs ?? internalPrimeRaw.updated_ts_ms),
    },
    wealthGoal: {
      goalId: text(goal.goal_id ?? goal.goalId),
      name: text(goal.name ?? goal.title),
      targetUsd: num(goal.target_usd ?? goal.targetUsd ?? goal.target),
      currentUsd: num(goal.current_usd ?? goal.currentUsd ?? goal.current),
      targetReturnPct: num(goal.target_return_pct ?? goal.targetReturnPct),
      timeframeDays: num(goal.timeframe_days ?? goal.timeframeDays),
      drawdownLimitPct: num(goal.drawdown_limit_pct ?? goal.drawdownLimitPct),
      riskTolerance: text(goal.risk_tolerance ?? goal.riskTolerance),
      progressPct: num(goal.progress_pct ?? goal.progressPct),
      requiredVelocityUsdPerDay: num(goal.required_velocity_usd_per_day ?? goal.requiredVelocityUsdPerDay),
      currentVelocityUsdPerDay: num(goal.current_velocity_usd_per_day ?? goal.currentVelocityUsdPerDay),
      status: text(goal.status),
      updatedTsMs: num(goal.updated_ts_ms ?? goal.updatedTsMs),
    },
    omar: {
      enabled: bool(summary.omar?.enabled),
      mode: text(summary.omar?.mode),
      recommendation: text(summary.omar?.recommendation),
      action: text(summary.omar?.action),
      sizePreference: num(summary.omar?.size_preference ?? summary.omar?.sizePreference),
      gasPreference: text(summary.omar?.gas_preference ?? summary.omar?.gasPreference),
      learningEligible: bool(summary.omar?.learning_eligible ?? summary.omar?.learningEligible),
      learningReasonCode: text(summary.omar?.learning_reason_code ?? summary.omar?.learningReasonCode),
      lastDecisionId: text(summary.omar?.last_decision_id ?? summary.omar?.lastDecisionId),
    },
    risk: {
      ok: bool(summary.risk?.ok),
      status: text(summary.risk?.status),
      reasonCodes: Array.isArray(summary.risk?.reason_codes ?? summary.risk?.reasonCodes) ? (summary.risk.reason_codes ?? summary.risk.reasonCodes).map(String) : undefined,
      drawdownPct: num(summary.risk?.drawdown_pct ?? summary.risk?.drawdownPct),
      riskScore: num(summary.risk?.risk_score ?? summary.risk?.riskScore),
      capitalLimitUsd: num(summary.risk?.capital_limit_usd ?? summary.risk?.capitalLimitUsd),
      activeFamilies: Array.isArray(summary.active_families) ? summary.active_families.map(String) : undefined,
      blockedFamilies: Array.isArray(summary.blocked_families) ? summary.blocked_families.map(String) : undefined,
      liveAuthority: Boolean(health.autoTrading && !health.dryRun),
    },
    opportunities,
    activity: { ...activity, decisions },
    mev,
    blockspace,
    alphaMarketplace,
    observedTsMs,
    freshness,
  };
}
