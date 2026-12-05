import { canonicalXaiDecision } from './canonicalContracts';
import { sanitizeDiagnosticText } from './diagnosticSanitizer';

type UnknownRecord = Record<string, unknown>;

type DecisionRead = {
  payload: UnknownRecord;
  failed: boolean;
  error?: string;
};

type LifecycleContext = {
  decision: UnknownRecord;
  decisionOutcome: UnknownRecord;
  decisionMatched: boolean;
  settlement: UnknownRecord;
  settlementMatched: boolean;
  metadata: UnknownRecord;
  lineage: UnknownRecord;
};

type LifecycleValues = {
  opportunityId?: string;
  routeId?: string;
  strategyLabel?: string;
  strategyId?: string;
  action?: string;
  admissionAllowed?: boolean;
  admissionReasons?: string[];
  governanceAllowed?: boolean;
  sizingId?: string;
  executionId?: string;
  receiptId?: string;
  txHash?: string;
  outcomeId?: string;
  settlementVerified: boolean;
  expectedNetUsd?: number;
  realizedNetUsd?: number;
  expectationErrorUsd?: number;
  learningRecorded?: boolean;
  decisionObservedAtMs?: number;
  settlementObservedAtMs?: number;
};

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

function record(value: unknown): UnknownRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as UnknownRecord;
}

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
  if (!Number.isFinite(parsed)) return undefined;
  return parsed;
}

function boolean(value: unknown): boolean | undefined {
  if (typeof value !== 'boolean') return undefined;
  return value;
}

function strings(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === 'string');
}

async function readDecision(baseUrl: string, decisionId: string, adminKey?: string): Promise<DecisionRead> {
  try {
    const payload = record(await canonicalXaiDecision(baseUrl, decisionId, adminKey));
    return { payload, failed: false };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { payload: {}, failed: true, error: sanitizeDiagnosticText(message) ?? '' };
  }
}

function readDecisionItem(payload: UnknownRecord, decisionId: string): { decision: UnknownRecord; matched: boolean } {
  const item = record(payload.item);
  const itemId = text(item.decision_id ?? item.decisionId);
  const matched = Boolean(itemId && itemId === decisionId);
  return { decision: matched ? item : {}, matched };
}

function readCanonicalSettlement(payload: UnknownRecord, decisionId: string): { settlement: UnknownRecord; matched: boolean } {
  const settlement = record(payload.canonical_settlement);
  const lineage = record(settlement.canonical_lineage);
  const settlementId = text(settlement.decision_id ?? lineage.decision_id);
  const matched = settlementId === decisionId
    && settlement.source === 'phase2_canonical_outcome_ledger'
    && settlement.status === 'settled';
  return { settlement: matched ? settlement : {}, matched };
}

function createContext(payload: UnknownRecord, decisionId: string): LifecycleContext {
  const decisionResult = readDecisionItem(payload, decisionId);
  const settlementResult = readCanonicalSettlement(payload, decisionId);
  const settlement = settlementResult.settlement;
  return {
    decision: decisionResult.decision,
    decisionOutcome: record(decisionResult.decision.outcome),
    decisionMatched: decisionResult.matched,
    settlement,
    settlementMatched: settlementResult.matched,
    metadata: record(settlement.metadata),
    lineage: record(settlement.canonical_lineage),
  };
}

function readField(context: LifecycleContext, ...keys: string[]): unknown {
  for (const key of keys) {
    const value = first(
      context.lineage[key],
      context.settlement[key],
      context.metadata[key],
      context.decision[key],
      context.decisionOutcome[key],
    );
    if (value !== undefined) return value;
  }
  return undefined;
}

function timestampMs(value: unknown, multiplier: number): number | undefined {
  const parsed = number(value);
  if (parsed === undefined) return undefined;
  const milliseconds = parsed * multiplier;
  if (!Number.isFinite(new Date(milliseconds).getTime())) return undefined;
  return milliseconds;
}

function createValues(context: LifecycleContext): LifecycleValues {
  const settlementVerified = context.settlementMatched
    && boolean(context.settlement.settlement_verified) === true;
  const receiptId = text(readField(context, 'receipt_id', 'receiptId'));
  const txHash = text(first(context.settlement.tx_hash, context.decision.tx_hash));
  return {
    opportunityId: text(first(context.decision.opportunity_id, context.decision.opportunityId, readField(context, 'opportunity_id'))),
    routeId: text(first(context.decision.route_id, context.decision.routeId, readField(context, 'route_id'))),
    strategyLabel: text(context.decision.strategy),
    strategyId: text(readField(context, 'strategy_id', 'strategyId')),
    action: text(first(context.decision.action, readField(context, 'action'))),
    admissionAllowed: boolean(readField(context, 'admission_allowed', 'admissionAllowed', 'allowed')),
    admissionReasons: strings(first(context.metadata.admission_reason_codes, context.metadata.admissionReasonCodes, context.decision.admission_reason_codes, context.decision.admissionReasonCodes)),
    governanceAllowed: boolean(readField(context, 'governance_allowed', 'governanceAllowed')),
    sizingId: text(readField(context, 'sizing_id', 'sizingId')),
    executionId: text(readField(context, 'execution_id', 'executionId')),
    receiptId,
    txHash,
    outcomeId: text(readField(context, 'outcome_id', 'outcomeId')),
    settlementVerified,
    expectedNetUsd: context.settlementMatched ? number(context.settlement.expected_net_usd) : undefined,
    realizedNetUsd: settlementVerified ? number(context.settlement.realized_net_usd) : undefined,
    expectationErrorUsd: settlementVerified ? number(first(context.metadata.expectation_error, context.metadata.expectationError)) : undefined,
    learningRecorded: boolean(first(context.metadata.learning_recorded, context.metadata.learningRecorded, context.decision.learning_recorded, context.decision.learningRecorded)),
    decisionObservedAtMs: timestampMs(context.decision.ts, 1000),
    settlementObservedAtMs: timestampMs(context.settlement.settled_ts_ms, 1),
  };
}

function stage(
  key: string,
  label: string,
  state: LifecycleStageState,
  identity?: string,
  detail?: string,
  reasonCodes?: string[],
  observedAtMs?: number,
): CanonicalLifecycleStage {
  return { key, label, state, identity, detail, reasonCodes, observedAtMs };
}

function identityState(identity?: string): LifecycleStageState {
  return identity ? 'recorded' : 'unavailable';
}

function booleanState(value?: boolean): LifecycleStageState {
  if (value === undefined) return 'unavailable';
  return value ? 'allowed' : 'blocked';
}

function settlementState(matched: boolean, verified: boolean): LifecycleStageState {
  if (!matched) return 'unavailable';
  return verified ? 'verified' : 'unverified';
}

function economicsState(verified: boolean): LifecycleStageState {
  return verified ? 'verified' : 'unavailable';
}

function learningState(value?: boolean): LifecycleStageState {
  if (value === undefined) return 'unavailable';
  return value ? 'recorded' : 'unverified';
}

function createStages(context: LifecycleContext, values: LifecycleValues, decisionId: string): CanonicalLifecycleStage[] {
  const opportunityDetail = values.routeId ? `Route ${values.routeId}` : undefined;
  const receiptIdentity = values.receiptId ?? values.txHash;
  const receiptDetail = values.txHash ? `Transaction ${values.txHash}` : undefined;
  const settlementDetail = context.settlementMatched
    ? 'Exact decision match in canonical settlement ledger'
    : 'No exact canonical settlement projection returned for this decision';
  const economicsDetail = values.realizedNetUsd === undefined
    ? 'Realized values withheld until canonical settlement is verified'
    : `Realized net USD ${values.realizedNetUsd}`;
  const expectationDetail = values.expectationErrorUsd === undefined
    ? 'Unavailable until verified settlement evidence supplies the value'
    : `Expected-versus-realized error USD ${values.expectationErrorUsd}`;

  return [
    stage('opportunity', 'Opportunity', identityState(values.opportunityId), values.opportunityId, opportunityDetail),
    stage('decision', 'Decision', identityState(context.decisionMatched ? decisionId : undefined), context.decisionMatched ? decisionId : undefined, values.action, undefined, values.decisionObservedAtMs),
    stage('governance', 'Governance', booleanState(values.governanceAllowed)),
    stage('admission', 'Admission', booleanState(values.admissionAllowed), undefined, undefined, values.admissionReasons),
    stage('sizing', 'Sizing', identityState(values.sizingId), values.sizingId),
    stage('execution', 'Execution', identityState(values.executionId), values.executionId),
    stage('receipt', 'Receipt', identityState(receiptIdentity), values.receiptId, receiptDetail),
    stage('settlement', 'Settlement', settlementState(context.settlementMatched, values.settlementVerified), values.outcomeId, settlementDetail, undefined, values.settlementObservedAtMs),
    stage('economics', 'Realized economics', economicsState(values.settlementVerified), undefined, economicsDetail),
    stage('expectation_error', 'Expectation error', values.settlementVerified && values.expectationErrorUsd !== undefined ? 'verified' : 'unavailable', undefined, expectationDetail),
    stage('learning', 'OMAR learning', learningState(values.learningRecorded)),
    stage('attribution', 'Strategy attribution', identityState(values.strategyId), values.strategyId, values.strategyLabel),
  ];
}

function sourceStatus(read: DecisionRead, context: LifecycleContext): CanonicalDecisionLifecycleDetail['sourceStatus'] {
  if (read.failed) return { decisionAudit: 'unavailable', canonicalSettlement: 'unavailable' };
  return {
    decisionAudit: context.decisionMatched ? 'available' : 'not_found',
    canonicalSettlement: context.settlementMatched ? 'available' : 'not_found',
  };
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
  const read = await readDecision(baseUrl, decisionId, adminKey);
  const context = createContext(read.payload, decisionId);
  const values = createValues(context);
  return {
    requestedDecisionId: decisionId,
    opportunityId: values.opportunityId,
    routeId: values.routeId,
    strategyLabel: values.strategyLabel,
    strategyId: values.strategyId,
    action: values.action,
    expectedNetUsd: values.expectedNetUsd,
    realizedNetUsd: values.realizedNetUsd,
    expectationErrorUsd: values.expectationErrorUsd,
    settlementVerified: values.settlementVerified,
    stages: createStages(context, values, decisionId),
    sourceStatus: sourceStatus(read, context),
    sourceErrors: read.error ? [`decision_detail: ${read.error}`] : [],
  };
}
