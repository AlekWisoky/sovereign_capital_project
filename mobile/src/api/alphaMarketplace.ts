import { apiGet } from './client';
import type {
  AlphaMarketplaceItem,
  AlphaMarketplaceSnapshot,
  StrategySleeveProjection,
} from '../domain/canonical';

type UnknownRecord = Record<string, unknown>;

function record(value: unknown): UnknownRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : {};
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function number(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function stringArray(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : undefined;
}

function object(value: unknown): Readonly<UnknownRecord> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : undefined;
}

function normalizeItem(value: unknown): AlphaMarketplaceItem {
  const row = record(value);
  return {
    submissionId: text(row.submissionId),
    // Strategy identity is intentionally independent from decision_id.
    strategyId: text(row.strategyId),
    title: text(row.title),
    contributor: text(row.contributor),
    family: text(row.family),
    thesis: text(row.thesis),
    origin: text(row.origin),
    parentStrategyIds: stringArray(row.parentStrategyIds),
    generatingEngine: text(row.generatingEngine),
    agentId: text(row.agentId),
    expectedEconomics: object(row.expectedEconomics),
    evidence: object(row.evidence),
    settingsPatch: object(row.settingsPatch),
    safetyPatch: object(row.safetyPatch),
    structurePatch: object(row.structurePatch),
    mutationHistory: stringArray(row.mutationHistory),
    reviewState: text(row.reviewState),
    stage: text(row.stage),
    governanceStatus: text(row.governanceStatus),
    capitalSleeveStatus: text(row.capitalSleeveStatus),
    promotionReason: text(row.promotionReason),
    createdTs: number(row.createdTs),
    profitSharingPlaceholder: typeof row.profitSharingPlaceholder === 'boolean'
      ? row.profitSharingPlaceholder
      : undefined,
  };
}

function normalizeSleeve(value: unknown): StrategySleeveProjection {
  const row = record(value);
  return {
    strategyId: text(row.strategyId),
    capitalSleeveStatus: text(row.capitalSleeveStatus),
    primeCommittedUsd: number(row.primeCommittedUsd),
    settledCount: number(row.settledCount),
    expectedNetUsd: number(row.expectedNetUsd),
    realizedNetUsd: number(row.realizedNetUsd),
    expectationErrorUsd: number(row.expectationErrorUsd),
    verifiedSettlementCount: number(row.verifiedSettlementCount),
    decisionIds: stringArray(row.decisionIds),
    receiptIds: stringArray(row.receiptIds),
  };
}

function normalizeSleeves(value: unknown): Record<string, StrategySleeveProjection> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return Object.fromEntries(
    Object.entries(value as UnknownRecord).map(([strategyId, sleeve]) => [
      strategyId,
      normalizeSleeve(sleeve),
    ]),
  );
}

function normalizeSnapshot(value: unknown): AlphaMarketplaceSnapshot {
  const row = record(value);
  const sleeve = record(row.sleeveProjection);
  const items = Array.isArray(row.items) ? row.items.map(normalizeItem) : [];
  return {
    ok: typeof row.ok === 'boolean' ? row.ok : undefined,
    enabled: typeof row.enabled === 'boolean' ? row.enabled : undefined,
    contract: object(row.contract),
    sleeveProjection: row.sleeveProjection === undefined ? undefined : {
      ok: typeof sleeve.ok === 'boolean' ? sleeve.ok : undefined,
      reasonCode: text(sleeve.reason_code ?? sleeve.reasonCode),
      primeState: object(sleeve.primeState),
      sleeves: normalizeSleeves(sleeve.sleeves),
    },
    items,
  };
}

export async function getAlphaMarketplace(
  baseUrl: string,
  adminKey?: string,
): Promise<AlphaMarketplaceSnapshot> {
  const headers = adminKey ? { 'X-Admin-Key': adminKey } : undefined;
  const raw = await apiGet(baseUrl, '/api/fund/alpha-marketplace', headers);
  return normalizeSnapshot(raw);
}
