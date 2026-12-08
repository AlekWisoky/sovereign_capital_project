import {
  multichainState as fetchMultichainState,
  multichainSummary as fetchMultichainSummary,
  type JsonObject,
} from "./client";

export type MultichainSummaryResponse = JsonObject & {
  active: string;
  chains: Record<string, JsonObject>;
  summaryContract: JsonObject & {
    truthFamily: "multichain_runtime";
    readModel: "multichain_runtime_summary_projection_v1";
  };
};

export type MultichainStateResponse = JsonObject & {
  active: string;
  chains: Record<string, JsonObject>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requireChainMap(value: unknown): Record<string, JsonObject> {
  if (!isRecord(value)) throw new Error("multichain_chains_unavailable");
  const entries = Object.entries(value);
  if (entries.some(([, chain]) => !isRecord(chain))) {
    throw new Error("multichain_chain_snapshot_invalid");
  }
  return value as Record<string, JsonObject>;
}

function requireSummaryContract(
  value: unknown,
): MultichainSummaryResponse["summaryContract"] {
  if (
    !isRecord(value)
    || value.truthFamily !== "multichain_runtime"
    || value.readModel !== "multichain_runtime_summary_projection_v1"
  ) {
    throw new Error("multichain_summary_contract_mismatch");
  }
  return value as MultichainSummaryResponse["summaryContract"];
}

function requireActiveChain(
  value: unknown,
  chains: Record<string, JsonObject>,
): string {
  if (typeof value !== "string") throw new Error("multichain_active_chain_missing");
  if (!chains[value]) throw new Error("multichain_active_chain_missing_from_summary");
  return value;
}

function parseMultichainSummary(value: unknown): MultichainSummaryResponse {
  if (!isRecord(value)) throw new Error("multichain_summary_unavailable");
  const summaryContract = requireSummaryContract(value.summaryContract);
  const chains = requireChainMap(value.chains);
  const active = requireActiveChain(value.active, chains);
  return {
    ...value,
    active,
    chains,
    summaryContract,
  } as MultichainSummaryResponse;
}

export async function getMultichainSummary(
  baseUrl: string,
  adminKey?: string,
): Promise<MultichainSummaryResponse> {
  const payload = await fetchMultichainSummary(baseUrl, adminKey);
  return parseMultichainSummary(payload);
}

export async function getMultichainState(
  baseUrl: string,
  adminKey?: string,
): Promise<MultichainStateResponse> {
  const payload = await fetchMultichainState(baseUrl, adminKey);
  if (!isRecord(payload)) throw new Error("multichain_state_unavailable");
  if (typeof payload.active !== "string") throw new Error("multichain_active_chain_missing");
  const chains = requireChainMap(payload.chains);
  if (!chains[payload.active]) throw new Error("multichain_active_chain_missing_from_state");
  return {
    ...payload,
    active: payload.active,
    chains,
  } as MultichainStateResponse;
}
