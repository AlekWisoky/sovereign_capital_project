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

export type CanonicalDecisionLifecycleRequest = {
  baseUrl: string;
  decisionId: string;
  adminKey?: string;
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
  if (value === null) return {};
  if (typeof value !== 'object') return {};
  if (Array.isArray(value)) return {};
  return value as UnknownRecord;
}

function first(...values: unknown[]): unknown {
  for (const value of values) {
    if (value === undefined) continue;
    if (value === null) continue;
    if (value === '') continue;
    return value;
  }
  return undefined;
}

function text(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined;
  if (typeof value === 'number') return String(value);
  return undefined;
}

function number(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (value === null) return undefined;
  if (value === '') return undefined;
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

async function readDecision(request: CanonicalDecisionLifecycleRequest): Promise<DecisionRead> {
  try {
    const payload = record(await canonicalXaiDecision(request.baseUrl, request.decisionId, request.adminKey));
    return { payload, failed: false };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { payload: {}, failed: true, error: sanitizeDiagnosticText(message) ?? '' };
  }
}

function readDecisionItem(input: { payload: UnknownRecord; decisionId: string }): { decision: UnknownRecord; matched: boolean } {
  const item = record(input.payload.item);
  const itemId = text(item.decision_id ?? item.decisionId);
  if (!itemId) return { decision: {}, matched: false };
  if (itemId !== input.decisionId) return { decision: {}, matched: false };
  return { decision: item, matched: true };
}

function readCanonicalSettlement(input: { payload: UnknownRecord; decisionId: string }): { settlement: UnknownRecord; matched: boolean } {
  const settlement = record(input.payload.canonical_settlement);
  const lineage = record(settlement.canonical_lineage);
  const settlementId = text(settlement.decision_id ?? lineage.decision_id);
  if (settlementId !== input.decisionId) return { settlement: {}, matched: false };
  if (settlement.source !== 'phase2_canonical_outcome_ledger') return { settlement: {}, matched: false };
  if (settlement.status !== 'settled') return { settlement: {}, matched: false };
  return { settlement, matched: true };
}

function createContext(input: { payload: UnknownRecord; decisionId: string }): LifecycleContext {
  const decisionResult = readDecisionItem(input);
  const settlementResult = readCanonicalSettlement(input);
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

function readField(input: { context: LifecycleContext; keys: string[] }): unknown {
  for (const key of input.keys) {
    const value = first(
      input.context.lineage[key],
      input.context.settlement[key],
      input.context.metadata[key],
      input.context.decision[key],
      input.context.decisionOutcome[key],
    );
    if (value !== undefined) return value;
  }
  return undefined;
}

function timestampMs(input: { value: unknown; multiplier: number }): number | undefined {
  const parsed = number(input.value);
  if (parsed === undefined) return undefined;
  const milliseconds = parsed * input.multiplier;
  if (!Number.isFinite(new Date(milliseconds).getTime())) return undefined;
  return milliseconds;
}

function createValues(context: LifecycleContext): LifecycleValues {
  const verifiedFlag = boolean(context.settlement.settlement_verified);
  const settlementVerified = context.settlementMatched ? verifiedFlag === true : false;

  const read = (keys: string[]) => readField({ context, keys });
  const expectedNetUsd = context.settlementMatched ? number(context.settlement.expected_net_usd) : undefined;
  const realizedNetUsd = settlementVerified ? number(context.settlement.realized_net_usd) : undefined;
  const expectationErrorUsd = settlementVerified
    ? number(first(context.metadata.expectation_error, context.metadata.expectationError))
    : undefined;

  return {
    opportunityId: text(first(context.decision.opportunity_id, context.decision.opportunityId, read(['opportunity_id']))),
    routeId: text(first(context.decision.route_id, context.decision.routeId, read(['route_id']))),
    strategyLabel: text(context.decision.strategy),
    strategyId: text(read(['strategy_id', 'strategyId'])),
    action: text(first(context.decision.action, read(['action']))),
    admissionAllowed: boolean(read(['admission_allowed', 'admissionAllowed', 'allowed'])),
    admissionReasons: strings(first(context.metadata.admission_reason_codes, context.metadata.admissionReasonCodes, context.decision.admission_reason_codes, context.decision.admissionReasonCodes)),
    governanceAllowed: boolean(read(['governance_allowed', 'governanceAllowed'])),
    sizingId: text(read(['sizing_id', 'sizingId'])),
    executionId: text(read(['execution_id', 'executionId'])),
    receiptId: text(read(['receipt_id', 'receiptId'])),
    txHash: text(first(context.settlement.tx_hash, context.decision.tx_hash)),
    outcomeId: text(read(['outcome_id', 'outcomeId'])),
    settlementVerified,
    expectedNetUsd,
    realizedNetUsd,
    expectationErrorUsd,
    learningRecorded: boolean(first(context.metadata.learning_recorded, context.metadata.learningRecorded, context.decision.learning_recorded, context.decision.learningRecorded)),
    decisionObservedAtMs: timestampMs({ value: context.decision.ts, multiplier: 1000 }),
    settlementObservedAtMs: timestampMs({ value: context.settlement.settled_ts_ms, multiplier: 1 }),
  };
}

function identityState(identity?: string): LifecycleStageState {
  if (!identity) return 'unavailable';
  return 'recorded';
}

function booleanState(value?: boolean): LifecycleStageState {
  if (value === undefined) return 'unavailable';
  if (value) return 'allowed';
  return 'blocked';
}

function settlementState(input: { matched: boolean; verified: boolean }): LifecycleStageState {
  if (!input.matched) return 'unavailable';
  if (input.verified) return 'verified';
  return 'unverified';
}

function learningState(value?: boolean): LifecycleStageState {
  if (value === undefined) return 'unavailable';
  if (value) return 'recorded';
  return 'unverified';
}

function opportunityStage(values: LifecycleValues): CanonicalLifecycleStage {
  const detail = values.routeId ? `Route ${values.routeId}` : undefined;
  return { key: 'opportunity', label: 'Opportunity', state: identityState(values.opportunityId), identity: values.opportunityId, detail };
}

function decisionStage(input: { context: LifecycleContext; values: LifecycleValues; decisionId: string }): CanonicalLifecycleStage {
  const identity = input.context.decisionMatched ? input.decisionId : undefined;
  return { key: 'decision', label: 'Decision', state: identityState(identity), identity, detail: input.values.action, observedAtMs: input.values.decisionObservedAtMs };
}

function governanceStage(values: LifecycleValues): CanonicalLifecycleStage {
  return { key: 'governance', label: 'Governance', state: booleanState(values.governanceAllowed) };
}

function admissionStage(values: LifecycleValues): CanonicalLifecycleStage {
  return { key: 'admission', label: 'Admission', state: booleanState(values.admissionAllowed), reasonCodes: values.admissionReasons };
}

function sizingStage(values: LifecycleValues): CanonicalLifecycleStage {
  return { key: 'sizing', label: 'Sizing', state: identityState(values.sizingId), identity: values.sizingId };
}

function executionStage(values: LifecycleValues): CanonicalLifecycleStage {
  return { key: 'execution', label: 'Execution', state: identityState(values.executionId), identity: values.executionId };
}

function receiptStage(values: LifecycleValues): CanonicalLifecycleStage {
  const identity = values.receiptId ?? values.txHash;
  const detail = values.txHash ? `Transaction ${values.txHash}` : undefined;
  return { key: 'receipt', label: 'Receipt', state: identityState(identity), identity, detail };
}

function settlementStage(input: { context: LifecycleContext; values: LifecycleValues }): CanonicalLifecycleStage {
  const detail = input.context.settlementMatched
    ? 'Exact decision match in canonical settlement ledger'
    : 'No exact canonical settlement projection returned for this decision';
  return {
    key: 'settlement',
    label: 'Settlement',
    state: settlementState({ matched: input.context.settlementMatched, verified: input.values.settlementVerified }),
    identity: input.values.outcomeId,
    detail,
    observedAtMs: input.values.settlementObservedAtMs,
  };
}

function economicsStage(values: LifecycleValues): CanonicalLifecycleStage {
  const detail = values.realizedNetUsd === undefined
    ? 'Realized values withheld until canonical settlement is verified'
    : `Realized net USD ${values.realizedNetUsd}`;
  return { key: 'economics', label: 'Realized economics', state: values.settlementVerified ? 'verified' : 'unavailable', detail };
}

function hasVerifiedExpectationError(values: LifecycleValues): boolean {
  if (!values.settlementVerified) return false;
  if (values.expectationErrorUsd === undefined) return false;
  return true;
}

function expectationErrorStage(values: LifecycleValues): CanonicalLifecycleStage {
  const verified = hasVerifiedExpectationError(values);
  const detail = values.expectationErrorUsd === undefined
    ? 'Unavailable until verified settlement evidence supplies the value'
    : `Expected-versus-realized error USD ${values.expectationErrorUsd}`;
  return { key: 'expectation_error', label: 'Expectation error', state: verified ? 'verified' : 'unavailable', detail };
}

function learningStage(values: LifecycleValues): CanonicalLifecycleStage {
  return { key: 'learning', label: 'OMAR learning', state: learningState(values.learningRecorded) };
}

function attributionStage(values: LifecycleValues): CanonicalLifecycleStage {
  return { key: 'attribution', label: 'Strategy attribution', state: identityState(values.strategyId), identity: values.strategyId, detail: values.strategyLabel };
}

function createStages(input: { context: LifecycleContext; values: LifecycleValues; decisionId: string }): CanonicalLifecycleStage[] {
  return [
    opportunityStage(input.values),
    decisionStage(input),
    governanceStage(input.values),
    admissionStage(input.values),
    sizingStage(input.values),
    executionStage(input.values),
    receiptStage(input.values),
    settlementStage(input),
    economicsStage(input.values),
    expectationErrorStage(input.values),
    learningStage(input.values),
    attributionStage(input.values),
  ];
}

function sourceStatus(input: { read: DecisionRead; context: LifecycleContext }): CanonicalDecisionLifecycleDetail['sourceStatus'] {
  if (input.read.failed) return { decisionAudit: 'unavailable', canonicalSettlement: 'unavailable' };
  return {
    decisionAudit: input.context.decisionMatched ? 'available' : 'not_found',
    canonicalSettlement: input.context.settlementMatched ? 'available' : 'not_found',
  };
}

function buildDetail(input: { read: DecisionRead; context: LifecycleContext; values: LifecycleValues; decisionId: string }): CanonicalDecisionLifecycleDetail {
  const values = input.values;
  return {
    requestedDecisionId: input.decisionId,
    opportunityId: values.opportunityId,
    routeId: values.routeId,
    strategyLabel: values.strategyLabel,
    strategyId: values.strategyId,
    action: values.action,
    expectedNetUsd: values.expectedNetUsd,
    realizedNetUsd: values.realizedNetUsd,
    expectationErrorUsd: values.expectationErrorUsd,
    settlementVerified: values.settlementVerified,
    stages: createStages({ context: input.context, values, decisionId: input.decisionId }),
    sourceStatus: sourceStatus({ read: input.read, context: input.context }),
    sourceErrors: input.read.error ? [`decision_detail: ${input.read.error}`] : [],
  };
}

/**
 * Uses the existing XAI detail read and its server-side exact-decision
 * canonical_settlement projection. The backend performs the physical ledger
 * lookup; the mobile client never searches a truncated recent-ledger window.
 */
export async function getCanonicalDecisionLifecycle(
  request: CanonicalDecisionLifecycleRequest,
): Promise<CanonicalDecisionLifecycleDetail> {
  const read = await readDecision(request);
  const context = createContext({ payload: read.payload, decisionId: request.decisionId });
  const values = createValues(context);
  return buildDetail({ read, context, values, decisionId: request.decisionId });
}
