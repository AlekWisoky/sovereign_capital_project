import {
  canonicalFundSummary,
  canonicalXaiDecision,
} from './canonicalContracts';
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
    fundLedger: 'available' | 'no_matching_settlement' | 'unavailable';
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

function canonicalDecisionId(row: UnknownRecord): string | undefined {
  const metadata = record(row.metadata);
  const lineage = record(metadata.canonical_lineage);
  const executionLineage = record(metadata.execution_lineage);
  return text(first(
    row.canonical_decision_id,
    row.decision_id,
    lineage.decision_id,
    executionLineage.decision_id,
    metadata.canonical_decision_id,
    metadata.decision_id,
  ));
}

function settlementRowForDecision(fundPayload: unknown, decisionId: string): UnknownRecord | undefined {
  const fund = record(fundPayload);
  const ledger = record(fund.ledger);
  const rows = Array.isArray(ledger.transactions)
    ? ledger.transactions
    : Array.isArray(ledger.tail) ? ledger.tail : [];
  return rows.find((candidate) => {
    const row = record(candidate);
    return text(row.tx_type) === 'receipt_settlement' && canonicalDecisionId(row) === decisionId;
  }) as UnknownRecord | undefined;
}

/**
 * Joins the existing XAI decision audit with the existing physical fund ledger.
 * A settlement is authoritative only when an exact decision_id match exists in
 * a receipt_settlement ledger row. Correlation IDs and transaction hashes are
 * never used as fallback identity joins.
 */
export async function getCanonicalDecisionLifecycle(
  baseUrl: string,
  decisionId: string,
  adminKey?: string,
): Promise<CanonicalDecisionLifecycleDetail> {
  const [decisionResult, fundResult] = await Promise.allSettled([
    canonicalXaiDecision(baseUrl, decisionId, adminKey),
    canonicalFundSummary(baseUrl, adminKey),
  ]);

  const sourceErrors: string[] = [];
  const decisionPayload = decisionResult.status === 'fulfilled'
    ? record(decisionResult.value)
    : {};
  const fundPayload = fundResult.status === 'fulfilled'
    ? record(fundResult.value)
    : {};

  if (decisionResult.status === 'rejected') {
    sourceErrors.push(`decision_audit: ${sanitizeDiagnosticText(decisionResult.reason instanceof Error ? decisionResult.reason.message : String(decisionResult.reason))}`);
  }
  if (fundResult.status === 'rejected') {
    sourceErrors.push(`fund_ledger: ${sanitizeDiagnosticText(fundResult.reason instanceof Error ? fundResult.reason.message : String(fundResult.reason))}`);
  }

  const item = record(decisionPayload.item);
  const itemId = text(item.decision_id ?? item.decisionId);
  const decisionMatched = Boolean(itemId && itemId === decisionId);
  const decision = decisionMatched ? item : {};
  const decisionOutcome = record(decision.outcome);
  const decisionLineage = record(decision.canonical_lineage);
  const settlementRow = fundResult.status === 'fulfilled'
    ? settlementRowForDecision(fundPayload, decisionId)
    : undefined;
  const metadata = record(settlementRow?.metadata);
  const ledgerLineage = record(metadata.canonical_lineage);
  const executionLineage = record(metadata.execution_lineage);

  const field = (...keys: string[]): unknown => {
    for (const key of keys) {
      const value = first(
        ledgerLineage[key],
        executionLineage[key],
        metadata[key],
        settlementRow?.[key],
        decisionLineage[key],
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
  const admissionReasons = strings(first(
    metadata.admission_reason_codes,
    decision.admission_reason_codes,
    decision.admissionReasonCodes,
  ));
  const governanceAllowed = boolean(field('governance_allowed', 'governanceAllowed'));
  const sizingId = text(field('sizing_id', 'sizingId'));
  const executionId = text(field('execution_id', 'executionId'));
  const receiptId = text(first(metadata.receipt_id, settlementRow?.receipt_id, ledgerLineage.receipt_id));
  const txHash = text(first(metadata.tx_hash, metadata.txHash, settlementRow?.receipt_id, decision.tx_hash));
  const outcomeId = text(field('outcome_id', 'outcomeId'));
  const settlementVerified = Boolean(
    settlementRow &&
    boolean(first(metadata.settlement_verified, metadata.truth_verified, metadata.outcome_truth_verified)) === true,
  );
  const settlementVerifiedValue = settlementRow
    ? boolean(first(metadata.settlement_verified, metadata.truth_verified, metadata.outcome_truth_verified))
    : undefined;
  const expectedNetUsd = number(first(metadata.expected_net_usd, metadata.expectedNetUsd, settlementRow?.expected_net_usd));
  const realizedNetUsd = settlementVerified
    ? number(first(metadata.realized_net_usd, metadata.realizedNetUsd, settlementRow?.realized_net_usd))
    : undefined;
  const expectationErrorUsd = settlementVerified
    ? number(first(metadata.expectation_error, metadata.expectationError, settlementRow?.expectation_error))
    : undefined;
  const learningRecorded = boolean(first(metadata.learning_recorded, metadata.learningRecorded, decision.learning_recorded, decision.learningRecorded));
  const decisionTs = number(decision.ts);
  const settlementTs = number(settlementRow?.ts_ms);

  const stage = (
    key: string,
    label: string,
    state: LifecycleStageState,
    identity?: string,
    detail?: string,
    reasonCodes?: string[],
    observedAtMs?: number,
  ): CanonicalLifecycleStage => ({
    key, label, state, identity, detail, reasonCodes, observedAtMs,
  });

  const stages: CanonicalLifecycleStage[] = [
    stage('opportunity', 'Opportunity', opportunityId ? 'recorded' : 'unavailable', opportunityId, routeId ? `Route ${routeId}` : undefined),
    stage('decision', 'Decision', decisionMatched ? 'recorded' : 'unavailable', decisionMatched ? decisionId : undefined, action, undefined, decisionTs === undefined ? undefined : decisionTs * 1000),
    stage('governance', 'Governance', governanceAllowed === undefined ? 'unavailable' : governanceAllowed ? 'allowed' : 'blocked'),
    stage('admission', 'Admission', admissionAllowed === undefined ? 'unavailable' : admissionAllowed ? 'allowed' : 'blocked', undefined, undefined, admissionReasons),
    stage('sizing', 'Sizing', sizingId ? 'recorded' : 'unavailable', sizingId),
    stage('execution', 'Execution', executionId ? 'recorded' : 'unavailable', executionId),
    stage('receipt', 'Receipt', receiptId || txHash ? 'recorded' : 'unavailable', receiptId, txHash ? `Transaction ${txHash}` : undefined),
    stage('settlement', 'Settlement', settlementVerified ? 'verified' : settlementVerifiedValue === false ? 'unverified' : 'unavailable', outcomeId, settlementRow ? 'Matched canonical receipt_settlement ledger row' : 'No exact canonical settlement row for this decision'),
    stage('economics', 'Realized economics', settlementVerified ? 'verified' : 'unavailable', undefined, realizedNetUsd === undefined ? 'Realized values withheld until canonical settlement is verified' : `Realized net USD ${realizedNetUsd}`),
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
    expectedNetUsd,
    realizedNetUsd,
    expectationErrorUsd,
    settlementVerified,
    stages,
    sourceStatus: {
      decisionAudit: decisionResult.status === 'rejected' ? 'unavailable' : decisionMatched ? 'available' : 'not_found',
      fundLedger: fundResult.status === 'rejected' ? 'unavailable' : settlementRow ? 'available' : 'no_matching_settlement',
    },
    sourceErrors,
  };
}
