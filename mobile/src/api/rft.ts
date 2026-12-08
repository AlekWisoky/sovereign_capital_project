import {
  replayBundle as fetchReplayBundle,
  sampleRftEpisodes,
  verifyReplay,
  type JsonObject,
} from "./client";

export type RftEpisode = {
  context: {
    episode_id: string;
    replay_event_id?: string;
    decision_id: string;
    chain: string;
    chain_id: number;
    block_number: number;
    opportunity_id: string;
    route_id?: string;
  };
  reference: JsonObject;
};

export type RftReplayBundle = JsonObject & {
  event_id: string;
  event_hash: string;
  decision_id: string;
  chain: string;
  chain_id: number;
  block_number: number;
};

export type RftReplayVerification = {
  ok: boolean;
  event_id: string;
  decision_id: string;
  computed_event_id: string;
  computed_decision_id: string;
  stored_hash: string;
  computed_hash: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requiredString(value: unknown, code: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(code);
  return value;
}

function parseEpisode(value: unknown): RftEpisode {
  if (!isRecord(value) || !isRecord(value.context)) {
    throw new Error("rft_episode_contract_invalid");
  }
  const context = value.context;
  const reference = isRecord(value.reference) ? value.reference : {};
  const chainId = Number(context.chain_id);
  const blockNumber = Number(context.block_number);
  if (!Number.isSafeInteger(chainId) || !Number.isSafeInteger(blockNumber)) {
    throw new Error("rft_episode_location_invalid");
  }
  return {
    context: {
      episode_id: requiredString(context.episode_id, "rft_episode_id_missing"),
      replay_event_id: typeof context.replay_event_id === "string" && context.replay_event_id.trim()
        ? context.replay_event_id
        : undefined,
      decision_id: requiredString(context.decision_id, "rft_decision_id_missing"),
      chain: requiredString(context.chain, "rft_chain_missing"),
      chain_id: chainId,
      block_number: blockNumber,
      opportunity_id: requiredString(context.opportunity_id, "rft_opportunity_id_missing"),
      route_id: typeof context.route_id === "string" ? context.route_id : undefined,
    },
    reference: reference as JsonObject,
  };
}

function requireReplayBundle(value: unknown): Record<string, unknown> {
  if (!isRecord(value) || value.ok !== true || !isRecord(value.bundle)) {
    throw new Error("rft_replay_bundle_unavailable");
  }
  return value.bundle;
}

function requireReplayBundleIdentity(bundle: Record<string, unknown>, eventId: string): void {
  if (bundle.event_id !== eventId) {
    throw new Error("rft_replay_bundle_identity_mismatch");
  }
}

function parseReplayBundleLocation(bundle: Record<string, unknown>): {
  chain_id: number;
  block_number: number;
} {
  const chainId = Number(bundle.chain_id);
  const blockNumber = Number(bundle.block_number);
  if (
    typeof bundle.event_hash !== "string"
    || typeof bundle.decision_id !== "string"
    || typeof bundle.chain !== "string"
    || !Number.isSafeInteger(chainId)
    || !Number.isSafeInteger(blockNumber)
  ) {
    throw new Error("rft_replay_bundle_contract_invalid");
  }
  return { chain_id: chainId, block_number: blockNumber };
}

function parseReplayBundle(value: unknown, eventId: string): RftReplayBundle {
  const bundle = requireReplayBundle(value);
  requireReplayBundleIdentity(bundle, eventId);
  return {
    ...bundle,
    ...parseReplayBundleLocation(bundle),
  } as RftReplayBundle;
}

export async function getRftEpisodeSample(
  baseUrl: string,
  limit = 5,
  adminKey?: string,
): Promise<RftEpisode[]> {
  const requestedLimit = Number.isFinite(limit) ? Math.trunc(limit) : 5;
  const safeLimit = Math.max(1, Math.min(100, requestedLimit));
  const payload = await sampleRftEpisodes(baseUrl, safeLimit, adminKey);
  if (!isRecord(payload) || payload.ok !== true || !Array.isArray(payload.items)) {
    throw new Error("rft_episode_sample_unavailable");
  }
  return payload.items.map(parseEpisode);
}

export async function getRftReplayBundle(
  baseUrl: string,
  eventId: string,
  adminKey?: string,
): Promise<RftReplayBundle> {
  const identity = requiredString(eventId, "rft_replay_event_id_required");
  const payload = await fetchReplayBundle(baseUrl, identity, adminKey);
  return parseReplayBundle(payload, identity);
}

export async function verifyRftReplayBundle(
  baseUrl: string,
  bundle: RftReplayBundle,
  adminKey?: string,
): Promise<RftReplayVerification> {
  const payload = await verifyReplay(baseUrl, { bundle }, adminKey);
  if (!isRecord(payload) || typeof payload.ok !== "boolean") {
    throw new Error("rft_replay_verification_unavailable");
  }
  if (payload.event_id !== bundle.event_id || typeof payload.decision_id !== "string") {
    throw new Error("rft_replay_verification_identity_mismatch");
  }
  const evidenceFields = [
    "computed_event_id",
    "computed_decision_id",
    "stored_hash",
    "computed_hash",
  ];
  if (evidenceFields.some((field) => typeof payload[field] !== "string")) {
    throw new Error("rft_replay_verification_evidence_invalid");
  }
  return payload as unknown as RftReplayVerification;
}
