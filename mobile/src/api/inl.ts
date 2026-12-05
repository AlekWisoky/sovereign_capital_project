import { apiGet, type JsonObject } from "./client";

export type InlOpportunityExplanation = {
  ok: true;
  opportunity_id: string;
  strategy?: string;
  why_this_strategy?: {
    regime?: string;
    margin_ratio?: number;
    p_success?: number;
    ev_wei?: string;
    consensus_score?: number;
    legs?: number;
  };
  show_regime_confidence?: {
    label?: string;
    confidence?: number;
  };
  explain_risk_path?: {
    mev_risk?: number;
    gas_mode?: string;
    safety?: JsonObject;
  };
  intent_id?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireOpportunityIdentity(value: string): string {
  const identity = String(value ?? "").trim();
  if (!identity) throw new Error("inl_opportunity_identity_required");
  return identity;
}

function explanationErrorCode(payload: unknown): string {
  if (!isRecord(payload)) return "inl_explanation_unavailable";
  if (payload.error === "opportunity_not_found") return "inl_opportunity_not_found";
  return "inl_explanation_unavailable";
}

function parseOpportunityExplanation(payload: unknown, identity: string): InlOpportunityExplanation {
  if (!isRecord(payload)) throw new Error("inl_explanation_unavailable");
  if (payload.ok !== true) throw new Error(explanationErrorCode(payload));
  const explanation = payload as unknown as InlOpportunityExplanation;
  if (explanation.opportunity_id !== identity) {
    throw new Error("inl_opportunity_identity_mismatch");
  }
  return explanation;
}

export async function getInlOpportunityExplanation(
  baseUrl: string,
  opportunityId: string,
  adminKey?: string,
): Promise<InlOpportunityExplanation> {
  const identity = requireOpportunityIdentity(opportunityId);
  const payload = await apiGet(
    baseUrl,
    `/api/inl/explain/opportunity/${encodeURIComponent(identity)}`,
    adminKey ? { "X-Admin-Key": adminKey } : undefined,
  );
  return parseOpportunityExplanation(payload, identity);
}
