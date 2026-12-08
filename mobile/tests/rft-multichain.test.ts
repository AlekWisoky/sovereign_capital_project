import assert from "node:assert/strict";
import test from "node:test";

import { getMultichainState, getMultichainSummary } from "../src/api/multichain";
import { getRftEpisodeSample, getRftReplayBundle, verifyRftReplayBundle } from "../src/api/rft";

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

test("multichain summary validates canonical contract and active chain", async () => {
  let requestUrl = "";
  await withFetch(async (input) => {
    requestUrl = String(input);
    return response({
      active: "ethereum",
      chains: {
        ethereum: { ok: true, metrics: { opportunities: 3 } },
        base: { ok: false, error: "runtime_unavailable" },
      },
      summaryContract,
    });
  }, async () => {
    const result = await getMultichainSummary("https://api.example.test/");
    assert.equal(requestUrl, "https://api.example.test/api/multichain/summary");
    assert.equal(result.active, "ethereum");
    assert.equal(result.chains.ethereum.ok, true);
    assert.equal(result.summaryContract.readModel, "multichain_runtime_summary_projection_v1");
  });
});

test("multichain summary rejects an unexpected read model", async () => {
  await withFetch(async () => response({
    active: "ethereum",
    chains: { ethereum: { ok: true } },
    summaryContract: { truthFamily: "runtime_operator", readModel: "runtime_operator_projection_v1" },
  }), async () => {
    await assert.rejects(getMultichainSummary("https://api.example.test"), /multichain_summary_contract_mismatch/);
  });
});

test("multichain summary rejects an active chain absent from its chain map", async () => {
  await withFetch(async () => response({
    active: "arbitrum",
    chains: { ethereum: { ok: true } },
    summaryContract,
  }), async () => {
    await assert.rejects(getMultichainSummary("https://api.example.test"), /multichain_active_chain_missing_from_summary/);
  });
});

test("multichain state exposes only object snapshots and validates active chain", async () => {
  let requestUrl = "";
  await withFetch(async (input) => {
    requestUrl = String(input);
    return response({
      active: "base",
      chains: { base: { ok: true, state: { ready: true } }, ethereum: { ok: false, error: "timeout" } },
    });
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
    return response({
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
        },
        reference: { quality: "best_known" },
      }],
    });
  }, async () => {
    const episodes = await getRftEpisodeSample("https://api.example.test", 500);
    assert.equal(requestUrl, "https://api.example.test/api/rft/episodes/sample?limit=100");
    assert.equal(episodes[0].context.replay_event_id, "event-1");
    assert.equal(episodes[0].context.decision_id, "decision-1");
    assert.equal(episodes[0].reference.quality, "best_known");
  });
});

test("RFT sample rejects malformed episode identity instead of inventing a replay ID", async () => {
  await withFetch(async () => response({
    ok: true,
    items: [{
      context: { episode_id: "episode-1", chain: "ethereum", chain_id: 1, block_number: 123, opportunity_id: "opp-1" },
      reference: {},
    }],
  }), async () => {
    await assert.rejects(getRftEpisodeSample("https://api.example.test"), /rft_decision_id_missing/);
  });
});

test("RFT sample rejects invalid block locations", async () => {
  await withFetch(async () => response({
    ok: true,
    items: [{
      context: {
        episode_id: "episode-1",
        decision_id: "decision-1",
        chain: "ethereum",
        chain_id: 1,
        block_number: "not-a-block",
        opportunity_id: "opportunity-1",
      },
      reference: {},
    }],
  }), async () => {
    await assert.rejects(getRftEpisodeSample("https://api.example.test"), /rft_episode_location_invalid/);
  });
});

test("RFT replay bundle URL-encodes and verifies exact replay event identity", async () => {
  let requestUrl = "";
  await withFetch(async (input) => {
    requestUrl = String(input);
    return response({
      ok: true,
      bundle: {
        event_id: "event one",
        event_hash: "stored-hash",
        decision_id: "decision-1",
        chain: "ethereum",
        chain_id: 1,
        block_number: 123,
      },
    });
  }, async () => {
    const bundle = await getRftReplayBundle("https://api.example.test", "event one");
    assert.equal(requestUrl, "https://api.example.test/api/rft/replay/bundle/event%20one");
    assert.equal(bundle.event_id, "event one");
    assert.equal(bundle.decision_id, "decision-1");
  });
});

test("RFT replay bundle rejects a response for a different event", async () => {
  await withFetch(async () => response({
    ok: true,
    bundle: {
      event_id: "other-event",
      event_hash: "hash",
      decision_id: "decision-1",
      chain: "ethereum",
      chain_id: 1,
      block_number: 123,
    },
  }), async () => {
    await assert.rejects(getRftReplayBundle("https://api.example.test", "expected-event"), /rft_replay_bundle_identity_mismatch/);
  });
});

test("RFT replay bundle rejects invalid chain and block metadata", async () => {
  await withFetch(async () => response({
    ok: true,
    bundle: {
      event_id: "event-1",
      event_hash: "hash",
      decision_id: "decision-1",
      chain: "ethereum",
      chain_id: "not-a-chain",
      block_number: 123,
    },
  }), async () => {
    await assert.rejects(getRftReplayBundle("https://api.example.test", "event-1"), /rft_replay_bundle_contract_invalid/);
  });
});

test("RFT verification preserves mismatch evidence as a failed result", async () => {
  let requestUrl = "";
  let requestBody: unknown;
  const bundle = {
    event_id: "event-1",
    event_hash: "stored-hash",
    decision_id: "decision-1",
    chain: "ethereum",
    chain_id: 1,
    block_number: 123,
  };
  await withFetch(async (input, init) => {
    requestUrl = String(input);
    requestBody = JSON.parse(String(init?.body ?? "{}"));
    return response({
      ok: false,
      event_id: "event-1",
      decision_id: "decision-1",
      computed_event_id: "event-1",
      computed_decision_id: "decision-1",
      stored_hash: "stored-hash",
      computed_hash: "different-hash",
    });
  }, async () => {
    const result = await verifyRftReplayBundle("https://api.example.test", bundle);
    assert.equal(requestUrl, "https://api.example.test/api/rft/replay/verify");
    assert.deepEqual(requestBody, { bundle });
    assert.equal(result.ok, false);
    assert.equal(result.stored_hash, "stored-hash");
    assert.equal(result.computed_hash, "different-hash");
  });
});
