import {
  replayBundle as fetchReplayBundle,
  sampleRftEpisodes,
  verifyReplay,
  type JsonObject,
} from "./client";

type RftIdentifier<Kind extends string> = string & { readonly __rftIdentifier: Kind };
type RftQuantity<Kind extends string> = number & { readonly __rftQuantity: Kind };

export type RftEpisodeId = RftIdentifier<"episode">;
export type RftEventId = RftIdentifier<"event">;
export type RftDecisionId = RftIdentifier<"decision">;
export type RftEventHash = RftIdentifier<"event-hash">;
export type RftChainName = RftIdentifier<"chain">;
export type RftOpportunityId = RftIdentifier<"opportunity">;
export type RftRouteId = RftIdentifier<"route">;
export type RftChainId = RftQuantity<"chain-id">;
export type RftBlockNumber = RftQuantity<"block-number">;

export type RftEpisode = {
  context: {
    episode_id: RftEpisodeId;
    replay_event_id?: RftEventId;
    decision_id: RftDecisionId;
    chain: RftChainName;
    chain_id: RftChainId;
    block_number: RftBlockNumber;
    opportunity_id: RftOpportunityId;
    route_id?: RftRouteId;
  };
  reference: JsonObject;
};

export type RftReplayBundle = JsonObject & {
  event_id: RftEventId;
  event_hash: RftEventHash;
  decision_id: RftDecisionId;
  chain: RftChainName;
  chain_id: RftChainId;
  block_number: RftBlockNumber;
};

export type RftReplayVerification = {
  ok: boolean;
  event_id: RftEventId;
  decision_id: RftDecisionId;
  computed_event_id: RftEventId;
  computed_decision_id: RftDecisionId;
  stored_hash: RftEventHash;
  computed_hash: RftEventHash;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function requiredIdentifier<Kind extends string>(value: unknown, code: string): RftIdentifier<Kind> {
  if (typeof value !== "string" || !value.trim()) throw new Error(code);
  return value as RftIdentifier<Kind>;
}

function stringIdentifier<Kind extends string>(value: unknown, code: string): RftIdentifier<Kind> {
  if (typeof value !== "string" || !value.trim()) throw new Error(code);
  return value as RftIdentifier<Kind>;
}

function safeInteger(value: unknown, code: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new Error(code);
  return parsed;
}

function safeChainId(value: unknown, code: string): RftChainId {
  const parsed = safeInteger(value, code);
  if (parsed <= 0) throw new Error(code);
  return parsed as RftChainId;
}

function safeBlockNumber(value: unknown, code: string): RftBlockNumber {
  const parsed = safeInteger(value, code);
  if (parsed < 0) throw new Error(code);
  return parsed as RftBlockNumber;
}

function optionalNonEmptyIdentifier<Kind extends string>(value: unknown): RftIdentifier<Kind> | undefined {
  return typeof value === "string" && value.trim() ? value as RftIdentifier<Kind> : undefined;
}

function optionalIdentifier<Kind extends string>(value: unknown): RftIdentifier<Kind> | undefined {
  return typeof value === "string" ? value as RftIdentifier<Kind> : undefined;
}

function requireEpisode(value: unknown): {
  context: Record<string, unknown>;
  reference: JsonObject;
} {
  if (!isRecord(value) || !isRecord(value.context)) {
    throw new Error("rft_episode_contract_invalid");
  }
  return {
    context: value.context,
    reference: isRecord(value.reference) ? value.reference as JsonObject : {},
  };
}

function parseEpisodeLocation(context: Record<string, unknown>): {
  chain_id: RftChainId;
  block_number: RftBlockNumber;
} {
  return {
    chain_id: safeChainId(context.chain_id, "rft_episode_location_invalid"),
    block_number: safeBlockNumber(context.block_number, "rft_episode_location_invalid"),
  };
}

function parseEpisode(value: unknown): RftEpisode {
  const { context, reference } = requireEpisode(value);
  return {
    context: {
      episode_id: requiredIdentifier<"episode">(context.episode_id, "rft_episode_id_missing"),
      replay_event_id: optionalNonEmptyIdentifier<"event">(context.replay_event_id),
      decision_id: requiredIdentifier<"decision">(context.decision_id, "rft_decision_id_missing"),
      chain: requiredIdentifier<"chain">(context.chain, "rft_chain_missing"),
      ...parseEpisodeLocation(context),
      opportunity_id: requiredIdentifier<"opportunity">(context.opportunity_id, "rft_opportunity_id_missing"),
      route_id: optionalIdentifier<"route">(context.route_id),
    },
    reference,
  };
}

function requireReplayEnvelope(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error("rft_replay_bundle_unavailable");
  return value;
}

function requireSuccessfulReplayEnvelope(envelope: Record<string, unknown>): void {
  if (envelope.ok !== true) throw new Error("rft_replay_bundle_unavailable");
}

function requireReplayBundleObject(envelope: Record<string, unknown>): Record<string, unknown> {
  if (!isRecord(envelope.bundle)) throw new Error("rft_replay_bundle_unavailable");
  return envelope.bundle;
}

function requireReplayBundle(value: unknown): Record<string, unknown> {
  const envelope = requireReplayEnvelope(value);
  requireSuccessfulReplayEnvelope(envelope);
  return requireReplayBundleObject(envelope);
}

function requireReplayBundleIdentity(bundle: Record<string, unknown>, eventId: RftEventId): void {
  if (bundle.event_id !== eventId) {
    throw new Error("rft_replay_bundle_identity_mismatch");
  }
}

function parseReplayBundleLocation(bundle: Record<string, unknown>): {
  event_hash: RftEventHash;
  decision_id: RftDecisionId;
  chain: RftChainName;
  chain_id: RftChainId;
  block_number: RftBlockNumber;
} {
  return {
    event_hash: stringIdentifier<"event-hash">(bundle.event_hash, "rft_replay_bundle_contract_invalid"),
    decision_id: stringIdentifier<"decision">(bundle.decision_id, "rft_replay_bundle_contract_invalid"),
    chain: stringIdentifier<"chain">(bundle.chain, "rft_replay_bundle_contract_invalid"),
    chain_id: safeChainId(bundle.chain_id, "rft_replay_bundle_contract_invalid"),
    block_number: safeBlockNumber(bundle.block_number, "rft_replay_bundle_contract_invalid"),
  };
}

function parseReplayBundle(value: unknown, eventId: RftEventId): RftReplayBundle {
  const bundle = requireReplayBundle(value);
  requireReplayBundleIdentity(bundle, eventId);
  return {
    ...bundle,
    event_id: eventId,
    ...parseReplayBundleLocation(bundle),
  } as RftReplayBundle;
}

function normalizeSampleLimit(limit: number): number {
  const requestedLimit = Number.isFinite(limit) ? Math.trunc(limit) : 5;
  return Math.max(1, Math.min(100, requestedLimit));
}

function requireSampleEnvelope(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error("rft_episode_sample_unavailable");
  return value;
}

function requireSuccessfulSampleEnvelope(envelope: Record<string, unknown>): void {
  if (envelope.ok !== true) throw new Error("rft_episode_sample_unavailable");
}

function requireSampleItems(envelope: Record<string, unknown>): unknown[] {
  if (!Array.isArray(envelope.items)) throw new Error("rft_episode_sample_unavailable");
  return envelope.items;
}

function parseSampleItems(value: unknown): unknown[] {
  const envelope = requireSampleEnvelope(value);
  requireSuccessfulSampleEnvelope(envelope);
  return requireSampleItems(envelope);
}

export async function getRftEpisodeSample(
  baseUrl: string,
  limit = 5,
  adminKey?: string,
): Promise<RftEpisode[]> {
  const payload = await sampleRftEpisodes(baseUrl, normalizeSampleLimit(limit), adminKey);
  return parseSampleItems(payload).map(parseEpisode);
}

export async function getRftReplayBundle(
  baseUrl: string,
  eventId: string,
  adminKey?: string,
): Promise<RftReplayBundle> {
  const identity = requiredIdentifier<"event">(eventId, "rft_replay_event_id_required");
  const payload = await fetchReplayBundle(baseUrl, identity, adminKey);
  return parseReplayBundle(payload, identity);
}

function requireVerificationPayload(value: unknown): Record<string, unknown> {
  if (!isRecord(value) || typeof value.ok !== "boolean") {
    throw new Error("rft_replay_verification_unavailable");
  }
  return value;
}

function parseVerificationIdentity(
  payload: Record<string, unknown>,
  bundle: RftReplayBundle,
): Pick<RftReplayVerification, "event_id" | "decision_id"> {
  if (payload.event_id !== bundle.event_id) {
    throw new Error("rft_replay_verification_identity_mismatch");
  }
  const decisionId = stringIdentifier<"decision">(
    payload.decision_id,
    "rft_replay_verification_identity_mismatch",
  );
  if (decisionId !== bundle.decision_id) {
    throw new Error("rft_replay_verification_identity_mismatch");
  }
  return {
    event_id: bundle.event_id,
    decision_id: decisionId,
  };
}

function parseVerificationEvidence(
  payload: Record<string, unknown>,
): Pick<RftReplayVerification, "computed_event_id" | "computed_decision_id" | "stored_hash" | "computed_hash"> {
  return {
    computed_event_id: stringIdentifier<"event">(payload.computed_event_id, "rft_replay_verification_evidence_invalid"),
    computed_decision_id: stringIdentifier<"decision">(payload.computed_decision_id, "rft_replay_verification_evidence_invalid"),
    stored_hash: stringIdentifier<"event-hash">(payload.stored_hash, "rft_replay_verification_evidence_invalid"),
    computed_hash: stringIdentifier<"event-hash">(payload.computed_hash, "rft_replay_verification_evidence_invalid"),
  };
}

function parseVerificationPayload(value: unknown, bundle: RftReplayBundle): RftReplayVerification {
  const payload = requireVerificationPayload(value);
  const identity = parseVerificationIdentity(payload, bundle);
  const evidence = parseVerificationEvidence(payload);
  const evidenceMatches = (
    evidence.computed_event_id === identity.event_id
    && evidence.computed_decision_id === identity.decision_id
    && evidence.stored_hash === bundle.event_hash
    && evidence.computed_hash === evidence.stored_hash
  );
  return {
    // The backend result is necessary but not sufficient: the client independently
    // binds the evidence to the requested bundle before exposing a verified state.
    ok: payload.ok === true && evidenceMatches,
    ...identity,
    ...evidence,
  };
}

export async function verifyRftReplayBundle(
  baseUrl: string,
  bundle: RftReplayBundle,
  adminKey?: string,
): Promise<RftReplayVerification> {
  const payload = await verifyReplay(baseUrl, { bundle }, adminKey);
  return parseVerificationPayload(payload, bundle);
}
