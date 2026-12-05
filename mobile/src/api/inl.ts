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

export async function getInlOpportunityExplanation(
  baseUrl: string,
  opportunityId: string,
  adminKey?: string,
): Promise<InlOpportunityExplanation> {
  const identity = String(opportunityId ?? "").trim();
  if (!identity) throw new Error("inl_opportunity_identity_required");

  const payload = await apiGet(
    baseUrl,
    `/api/inl/explain/opportunity/${encodeURIComponent(identity)}`,
    adminKey ? { "X-Admin-Key": adminKey } : undefined,
  );
  if (!isRecord(payload) || payload.ok !== true) {
    const code = isRecord(payload) && payload.error === "opportunity_not_found"
      ? "inl_opportunity_not_found"
      : "inl_explanation_unavailable";
    throw new Error(code);
  }
  if (String(payload.opportunity_id ?? "") !== identity) {
    throw new Error("inl_opportunity_identity_mismatch");
  }
  return payload as unknown as InlOpportunityExplanation;
}
