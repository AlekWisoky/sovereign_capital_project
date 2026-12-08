import assert from "node:assert/strict";
import test from "node:test";

import { getMultichainState, getMultichainSummary } from "../src/api/multichain";
import {
  getRftEpisodeSample,
  getRftReplayBundle,
  verifyRftReplayBundle,
  type RftReplayBundle,
} from "../src/api/rft";

function response(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function withFetch<T>(mockFetch: typeof fetch, action: () => Promise<T>): Promise<T> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFetch;
  try {
    return await action();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

const summaryContract = {
  truthFamily: "multichain_runtime",
  readModel: "multichain_runtime_summary_projection_v1",
};

function multichainSummaryPayload(overrides: Record<string, unknown> = {}) {
  return {
    active: "ethereum",
    chains: {
      ethereum: { ok: true, metrics: { opportunities: 3 } },
      base: { ok: false, error: "runtime_unavailable" },
    },
    summaryContract,
    ...overrides,
  };
}

function multichainStatePayload() {
  return {
    active: "base",
    chains: {
      base: { ok: true, state: { ready: true } },
      ethereum: { ok: false, error: "timeout" },
    },
  };
}

function samplePayload(context: Record<string, unknown> = {}) {
  return {
    ok: true,
    items: [{
      context: {
        episode_id: "episode-1",
        replay_event_id: "event-1",
        decision_id: "decision-1",
        chain: "ethereum",
        chain_id: 1,
        block_number: 123,
        opportunity_id: "opportunity-1",
        route_id: "route-1",
        ...context,
      },
      reference: { quality: "best_known" },
    }],
  };
}

function replayBundle(overrides: Record<string, unknown> = {}): RftReplayBundle {
  return {
    event_id: "event-1",
    event_hash: "stored-hash",
    decision_id: "decision-1",
    chain: "ethereum",
    chain_id: 1,
    block_number: 123,
    ...overrides,
  } as RftReplayBundle;
}

function replayBundlePayload(overrides: Record<string, unknown> = {}) {
  return { ok: true, bundle: replayBundle(overrides) };
}

function verificationPayload() {
  return {
    ok: false,
    event_id: "event-1",
    decision_id: "decision-1",
    computed_event_id: "event-1",
    computed_decision_id: "decision-1",
    stored_hash: "stored-hash",
    computed_hash: "different-hash",
  };
}

test("multichain summary validates canonical contract and active chain", async () => {
  let requestUrl = "";
  await withFetch(async (input) => {
    requestUrl = String(input);
    return response(multichainSummaryPayload());
  }, async () => {
    const result = await getMultichainSummary("https://api.example.test/");
    assert.equal(requestUrl, "https://api.example.test/api/multichain/summary");
    assert.equal(result.active, "ethereum");
    assert.equal(result.chains.ethereum.ok, true);
    assert.equal(result.summaryContract.readModel, "multichain_runtime_summary_projection_v1");
  });
});

test("multichain summary rejects an unexpected read model", async () => {
  await withFetch(async () => response(multichainSummaryPayload({
    summaryContract: { truthFamily: "runtime_operator", readModel: "runtime_operator_projection_v1" },
  })), async () => {
    await assert.rejects(getMultichainSummary("https://api.example.test"), /multichain_summary_contract_mismatch/);
  });
});

test("multichain summary rejects an active chain absent from its chain map", async () => {
  await withFetch(async () => response(multichainSummaryPayload({
    active: "arbitrum",
    chains: { ethereum: { ok: true } },
  })), async () => {
    await assert.rejects(getMultichainSummary("https://api.example.test"), /multichain_active_chain_missing_from_summary/);
  });
});

test("multichain state exposes only object snapshots and validates active chain", async () => {
  let requestUrl = "";
  await withFetch(async (input) => {
    requestUrl = String(input);
    return response(multichainStatePayload());
  }, async () => {
    const result = await getMultichainState("https://api.example.test");
    assert.equal(requestUrl, "https://api.example.test/api/multichain/state");
    assert.equal(result.active, "base");
    assert.equal(result.chains.base.ok, true);
  });
});

test("RFT sample validates episode identity and bounds requested sample size", async () => {
  let requestUrl = "";
  await withFetch(async (input) => {
    requestUrl = String(input);
    return response(samplePayload());
  }, async () => {
    const episodes = await getRftEpisodeSample("https://api.example.test", 500);
    assert.equal(requestUrl, "https://api.example.test/api/rft/episodes/sample?limit=100");
    assert.equal(episodes[0].context.replay_event_id, "event-1");
    assert.equal(episodes[0].context.decision_id, "decision-1");
    assert.equal(episodes[0].reference.quality, "best_known");
  });
});

test("RFT sample rejects an unavailable response envelope", async () => {
  await withFetch(async () => response({ ok: false, items: [] }), async () => {
    await assert.rejects(getRftEpisodeSample("https://api.example.test"), /rft_episode_sample_unavailable/);
  });
});

test("RFT sample rejects malformed episode identity instead of inventing a replay ID", async () => {
  await withFetch(async () => response(samplePayload({
    decision_id: undefined,
    replay_event_id: undefined,
  })), async () => {
    await assert.rejects(getRftEpisodeSample("https://api.example.test"), /rft_decision_id_missing/);
  });
});

test("RFT sample rejects invalid block locations", async () => {
  await withFetch(async () => response(samplePayload({ block_number: "not-a-block" })), async () => {
    await assert.rejects(getRftEpisodeSample("https://api.example.test"), /rft_episode_location_invalid/);
  });
});

test("RFT replay bundle URL-encodes and verifies exact replay event identity", async () => {
  let requestUrl = "";
  await withFetch(async (input) => {
    requestUrl = String(input);
    return response(replayBundlePayload({ event_id: "event one" }));
  }, async () => {
    const bundle = await getRftReplayBundle("https://api.example.test", "event one");
    assert.equal(requestUrl, "https://api.example.test/api/rft/replay/bundle/event%20one");
    assert.equal(bundle.event_id, "event one");
    assert.equal(bundle.decision_id, "decision-1");
  });
});

test("RFT replay bundle rejects a response for a different event", async () => {
  await withFetch(async () => response(replayBundlePayload({ event_id: "other-event" })), async () => {
    await assert.rejects(getRftReplayBundle("https://api.example.test", "expected-event"), /rft_replay_bundle_identity_mismatch/);
  });
});

test("RFT replay bundle rejects invalid chain and block metadata", async () => {
  await withFetch(async () => response(replayBundlePayload({ chain_id: "not-a-chain" })), async () => {
    await assert.rejects(getRftReplayBundle("https://api.example.test", "event-1"), /rft_replay_bundle_contract_invalid/);
  });
});

test("RFT replay bundle rejects malformed response envelopes", async () => {
  await withFetch(async () => response({ ok: true, bundle: null }), async () => {
    await assert.rejects(getRftReplayBundle("https://api.example.test", "event-1"), /rft_replay_bundle_unavailable/);
  });
});

test("RFT verification preserves mismatch evidence as a failed result", async () => {
  let requestUrl = "";
  let requestBody: unknown;
  const bundle = replayBundle();
  await withFetch(async (input, init) => {
    requestUrl = String(input);
    requestBody = JSON.parse(String(init?.body ?? "{}"));
    return response(verificationPayload());
  }, async () => {
    const result = await verifyRftReplayBundle("https://api.example.test", bundle);
    assert.equal(requestUrl, "https://api.example.test/api/rft/replay/verify");
    assert.deepEqual(requestBody, { bundle });
    assert.equal(result.ok, false);
    assert.equal(result.stored_hash, "stored-hash");
    assert.equal(result.computed_hash, "different-hash");
  });
});


test("RFT verification requires backend success and evidence bound to the requested bundle", async () => {
  const bundle = replayBundle();
  const validEvidence = {
    ok: true,
    event_id: "event-1",
    decision_id: "decision-1",
    computed_event_id: "event-1",
    computed_decision_id: "decision-1",
    stored_hash: "stored-hash",
    computed_hash: "stored-hash",
  };
  await withFetch(async () => response(validEvidence), async () => {
    const result = await verifyRftReplayBundle("https://api.example.test", bundle);
    assert.equal(result.ok, true);
  });

  for (const mismatch of [
    { computed_event_id: "other-event" },
    { computed_decision_id: "other-decision" },
    { stored_hash: "other-stored-hash" },
    { computed_hash: "other-computed-hash" },
  ]) {
    await withFetch(async () => response({ ...validEvidence, ...mismatch }), async () => {
      const result = await verifyRftReplayBundle("https://api.example.test", bundle);
      assert.equal(result.ok, false, JSON.stringify(mismatch));
    });
  }

  await withFetch(async () => response({ ...validEvidence, decision_id: "other-decision" }), async () => {
    await assert.rejects(
      verifyRftReplayBundle("https://api.example.test", bundle),
      /rft_replay_verification_identity_mismatch/,
    );
  });
});

test("RFT location validation accepts genesis block zero but rejects invalid chain IDs and negative blocks", async () => {
  await withFetch(async () => response(samplePayload({ block_number: 0 })), async () => {
    const episodes = await getRftEpisodeSample("https://api.example.test");
    assert.equal(episodes[0].context.block_number, 0);
  });
  await withFetch(async () => response(samplePayload({ chain_id: 0 })), async () => {
    await assert.rejects(getRftEpisodeSample("https://api.example.test"), /rft_episode_location_invalid/);
  });
  await withFetch(async () => response(samplePayload({ block_number: -1 })), async () => {
    await assert.rejects(getRftEpisodeSample("https://api.example.test"), /rft_episode_location_invalid/);
  });
});
