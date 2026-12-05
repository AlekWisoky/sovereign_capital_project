import assert from "node:assert/strict";
import test from "node:test";

import { canonicalInlDailyDigest } from "../src/api/canonicalContracts";
import { getInlOpportunityExplanation } from "../src/api/inl";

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

async function assertExplanationError(payload: unknown, opportunityId: string, expectedCode: string): Promise<void> {
  await withFetch(async () => response(payload), async () => {
    await assert.rejects(
      getInlOpportunityExplanation("https://api.example.test", opportunityId),
      new RegExp(expectedCode),
    );
  });
}

test("INL daily digest validates its canonical truth family and read model", async () => {
  let requestUrl = "";
  let requestHeaders: HeadersInit | undefined;
  await withFetch(async (input, init) => {
    requestUrl = String(input);
    requestHeaders = init?.headers;
    return response({
      ok: true,
      pnl: { window: 100 },
      behaveagent: { confidence: 0.63 },
      blockspace: { lane: "private" },
      summaryContract: {
        truthFamily: "inl_daily_digest",
        readModel: "inl_daily_digest_projection_v1",
      },
    });
  }, async () => {
    const result = await canonicalInlDailyDigest("https://api.example.test/", "operator-key");
    assert.equal(requestUrl, "https://api.example.test/api/inl/daily_digest");
    assert.equal(new Headers(requestHeaders).get("X-Admin-Key"), "operator-key");
    assert.equal(result.summaryContract?.truthFamily, "inl_daily_digest");
    assert.equal(result.pnl?.window, 100);
  });
});

test("INL daily digest rejects a mismatched canonical read model", async () => {
  await withFetch(async () => response({
    ok: true,
    summaryContract: {
      truthFamily: "xai_latest",
      readModel: "xai_latest_projection_v1",
    },
  }), async () => {
    await assert.rejects(
      canonicalInlDailyDigest("https://api.example.test"),
      /canonical_truth_family_mismatch/,
    );
  });
});

test("INL opportunity explanation URL-encodes and verifies the exact opportunity identity", async () => {
  let requestUrl = "";
  await withFetch(async (input) => {
    requestUrl = String(input);
    return response({
      ok: true,
      opportunity_id: "opp one",
      strategy: "flash_arb",
      why_this_strategy: { regime: "calm", legs: 2, ev_wei: "123" },
      show_regime_confidence: { label: "calm", confidence: 0.63 },
      explain_risk_path: { mev_risk: 0.1, gas_mode: "standard" },
      intent_id: "intent-1",
    });
  }, async () => {
    const result = await getInlOpportunityExplanation("https://api.example.test", "opp one");
    assert.equal(requestUrl, "https://api.example.test/api/inl/explain/opportunity/opp%20one");
    assert.equal(result.opportunity_id, "opp one");
    assert.equal(result.why_this_strategy?.ev_wei, "123");
  });
});

test("INL opportunity explanation rejects a response for a different opportunity", async () => {
  await assertExplanationError(
    { ok: true, opportunity_id: "other-opp" },
    "expected-opp",
    "inl_opportunity_identity_mismatch",
  );
});

test("INL opportunity explanation maps backend absence to an explicit unavailable code", async () => {
  await assertExplanationError(
    { ok: false, error: "opportunity_not_found" },
    "missing-opp",
    "inl_opportunity_not_found",
  );
});

test("INL opportunity explanation refuses an empty identity before making a request", async () => {
  let requested = false;
  await withFetch(async () => {
    requested = true;
    return response({});
  }, async () => {
    await assert.rejects(
      getInlOpportunityExplanation("https://api.example.test", " "),
      /inl_opportunity_identity_required/,
    );
    assert.equal(requested, false);
  });
});
