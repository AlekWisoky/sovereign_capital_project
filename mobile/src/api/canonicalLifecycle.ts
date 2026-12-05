import { canonicalXaiDecision } from './canonicalContracts';
import { sanitizeDiagnosticText } from './diagnosticSanitizer';

type UnknownRecord = Record<string, unknown>;

export type LifecycleStageState = 'recorded' | 'allowed' | 'blocked' | 'verified' | 'unverified' | 'unavailable';

export type CanonicalLifecycleStage = {
  key: string;
  label: string;
  state: LifecycleStageState;
  identity?: string;
  detail?: string;
  reasonCodes?: string[];
  observedAtMs?: number;
};

export type CanonicalDecisionLifecycleDetail = {
  requestedDecisionId: string;
  opportunityId?: string;
  routeId?: string;
  strategyLabel?: string;
  strategyId?: string;
  action?: string;
  expectedNetUsd?: number;
  realizedNetUsd?: number;
  expectationErrorUsd?: number;
  settlementVerified: boolean;
  stages: CanonicalLifecycleStage[];
  sourceStatus: {
    decisionAudit: 'available' | 'not_found' | 'unavailable';
    canonicalSettlement: 'available' | 'not_found' | 'unavailable';
  };
  sourceErrors: string[];
};

const record = (value: unknown): UnknownRecord =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : {};

function first(...values: unknown[]): unknown {
  return values.find((value) => value !== undefined && value !== null && value !== '');
}

function text(value: unknown): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const normalized = String(value).trim();
  return normalized || undefined;
}

function number(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function boolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function strings(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : undefined;
}

/**
 * Uses the existing XAI detail read and its server-side exact-decision
 * canonical_settlement projection. The backend performs the physical ledger
 * lookup; the mobile client never searches a truncated recent-ledger window.
 */
export async function getCanonicalDecisionLifecycle(
  baseUrl: string,
  decisionId: string,
  adminKey?: string,
): Promise<CanonicalDecisionLifecycleDetail> {
  let payload: UnknownRecord = {};
  let decisionReadFailed = false;
  let sourceError = '';
  try {
    payload = record(await canonicalXaiDecision(baseUrl, decisionId, adminKey));
  } catch (error: unknown) {
    decisionReadFailed = true;
    sourceError = sanitizeDiagnosticText(error instanceof Error ? error.message : String(error)) ?? '';
  }

  const item = record(payload.item);
  const itemId = text(item.decision_id ?? item.decisionId);
  const decisionMatched = Boolean(itemId && itemId === decisionId);
  const decision = decisionMatched ? item : {};
  const decisionOutcome = record(decision.outcome);
  const settlement = record(payload.canonical_settlement);
  const settlementDecisionId = text(settlement.decision_id ?? record(settlement.canonical_lineage).decision_id);
  const settlementMatched = Boolean(
    settlementDecisionId === decisionId &&
    settlement.source === 'phase2_canonical_outcome_ledger' &&
    settlement.status === 'settled',
  );
  const canonicalSettlement = settlementMatched ? settlement : {};
  const metadata = record(canonicalSettlement.metadata);
  const lineage = record(canonicalSettlement.canonical_lineage);

  const field = (...keys: string[]): unknown => {
    for (const key of keys) {
      const value = first(
        lineage[key],
        canonicalSettlement[key],
        metadata[key],
        decision[key],
        decisionOutcome[key],
      );
      if (value !== undefined) return value;
    }
    return undefined;
  };

  const opportunityId = text(first(decision.opportunity_id, decision.opportunityId, field('opportunity_id')));
  const routeId = text(first(decision.route_id, decision.routeId, field('route_id')));
  const strategyLabel = text(decision.strategy);
  const strategyId = text(field('strategy_id', 'strategyId'));
  const action = text(first(decision.action, field('action')));
  const admissionAllowed = boolean(field('admission_allowed', 'admissionAllowed', 'allowed'));
  const admissionReasons = strings(first(metadata.admission_reason_codes, metadata.admissionReasonCodes, decision.admission_reason_codes, decision.admissionReasonCodes));
  const governanceAllowed = boolean(field('governance_allowed', 'governanceAllowed'));
  const sizingId = text(field('sizing_id', 'sizingId'));
  const executionId = text(field('execution_id', 'executionId'));
  const receiptId = text(field('receipt_id', 'receiptId'));
  const txHash = text(first(canonicalSettlement.tx_hash, decision.tx_hash));
  const outcomeId = text(field('outcome_id', 'outcomeId'));
  const settlementVerifiedValue = settlementMatched
    ? boolean(canonicalSettlement.settlement_verified)
    : undefined;
  const settlementVerified = settlementMatched && settlementVerifiedValue === true;
  const expectedNetUsd = number(canonicalSettlement.expected_net_usd);
  const realizedNetUsd = settlementVerified ? number(canonicalSettlement.realized_net_usd) : undefined;
  const expectationErrorUsd = settlementVerified
    ? number(first(metadata.expectation_error, metadata.expectationError))
    : undefined;
  const learningRecorded = boolean(first(metadata.learning_recorded, metadata.learningRecorded, decision.learning_recorded, decision.learningRecorded));
  const decisionTs = number(decision.ts);
  const settlementTs = number(canonicalSettlement.settled_ts_ms);

  const stage = (
    key: string,
    label: string,
    state: LifecycleStageState,
    identity?: string,
    detail?: string,
    reasonCodes?: string[],
    observedAtMs?: number,
  ): CanonicalLifecycleStage => ({ key, label, state, identity, detail, reasonCodes, observedAtMs });

  const stages: CanonicalLifecycleStage[] = [
    stage('opportunity', 'Opportunity', opportunityId ? 'recorded' : 'unavailable', opportunityId, routeId ? `Route ${routeId}` : undefined),
    stage('decision', 'Decision', decisionMatched ? 'recorded' : 'unavailable', decisionMatched ? decisionId : undefined, action, undefined, decisionTs === undefined ? undefined : decisionTs * 1000),
    stage('governance', 'Governance', governanceAllowed === undefined ? 'unavailable' : governanceAllowed ? 'allowed' : 'blocked'),
    stage('admission', 'Admission', admissionAllowed === undefined ? 'unavailable' : admissionAllowed ? 'allowed' : 'blocked', undefined, undefined, admissionReasons),
    stage('sizing', 'Sizing', sizingId ? 'recorded' : 'unavailable', sizingId),
    stage('execution', 'Execution', executionId ? 'recorded' : 'unavailable', executionId),
    stage('receipt', 'Receipt', receiptId || txHash ? 'recorded' : 'unavailable', receiptId, txHash ? `Transaction ${txHash}` : undefined),
    stage('settlement', 'Settlement', settlementVerified ? 'verified' : settlementMatched ? 'unverified' : 'unavailable', outcomeId, settlementMatched ? 'Exact decision match in canonical settlement ledger' : 'No exact canonical settlement projection returned for this decision', undefined, settlementTs),
    stage('economics', 'Realized economics', settlementVerified ? 'verified' : 'unavailable', undefined, realizedNetUsd === undefined ? 'Realized values withheld until canonical settlement is verified' : `Realized net USD ${realizedNetUsd}`),
    stage('expectation_error', 'Expectation error', settlementVerified && expectationErrorUsd !== undefined ? 'verified' : 'unavailable', undefined, settlementVerified && expectationErrorUsd !== undefined ? `Expected-versus-realized error USD ${expectationErrorUsd}` : 'Unavailable until verified settlement evidence supplies the value'),
    stage('learning', 'OMAR learning', learningRecorded === undefined ? 'unavailable' : learningRecorded ? 'recorded' : 'unverified'),
    stage('attribution', 'Strategy attribution', strategyId ? 'recorded' : 'unavailable', strategyId, strategyLabel),
  ];

  return {
    requestedDecisionId: decisionId,
    opportunityId,
    routeId,
    strategyLabel,
    strategyId,
    action,
    expectedNetUsd: settlementMatched ? expectedNetUsd : undefined,
    realizedNetUsd,
    expectationErrorUsd,
    settlementVerified,
    stages,
    sourceStatus: {
      decisionAudit: decisionReadFailed ? 'unavailable' : decisionMatched ? 'available' : 'not_found',
      canonicalSettlement: decisionReadFailed ? 'unavailable' : settlementMatched ? 'available' : 'not_found',
    },
    sourceErrors: sourceError ? [`decision_detail: ${sourceError}`] : [],
  };
}
