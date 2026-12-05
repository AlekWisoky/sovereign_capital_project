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

test("INL daily digest validates its canonical truth family and read model", async () => {
  const originalFetch = globalThis.fetch;
  let requestUrl = "";
  let requestHeaders: HeadersInit | undefined;
  globalThis.fetch = (async (input, init) => {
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
  }) as typeof fetch;

  try {
    const result = await canonicalInlDailyDigest("https://api.example.test/", "operator-key");
    assert.equal(requestUrl, "https://api.example.test/api/inl/daily_digest");
    assert.equal(new Headers(requestHeaders).get("X-Admin-Key"), "operator-key");
    assert.equal(result.summaryContract?.truthFamily, "inl_daily_digest");
    assert.equal(result.pnl?.window, 100);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("INL daily digest rejects a mismatched canonical read model", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => response({
    ok: true,
    summaryContract: {
      truthFamily: "xai_latest",
      readModel: "xai_latest_projection_v1",
    },
  })) as typeof fetch;

  try {
    await assert.rejects(
      canonicalInlDailyDigest("https://api.example.test"),
      /canonical_truth_family_mismatch/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("INL opportunity explanation URL-encodes and verifies the exact opportunity identity", async () => {
  const originalFetch = globalThis.fetch;
  let requestUrl = "";
  globalThis.fetch = (async (input) => {
    requestUrl = String(input);
    return response({
      ok: true,
      opportunity_id: "opp/one",
      strategy: "flash_arb",
      why_this_strategy: { regime: "calm", legs: 2, ev_wei: "123" },
      show_regime_confidence: { label: "calm", confidence: 0.63 },
      explain_risk_path: { mev_risk: 0.1, gas_mode: "standard" },
      intent_id: "intent-1",
    });
  }) as typeof fetch;

  try {
    const result = await getInlOpportunityExplanation("https://api.example.test", "opp/one");
    assert.equal(requestUrl, "https://api.example.test/api/inl/explain/opportunity/opp%2Fone");
    assert.equal(result.opportunity_id, "opp/one");
    assert.equal(result.why_this_strategy?.ev_wei, "123");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("INL opportunity explanation rejects a response for a different opportunity", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => response({ ok: true, opportunity_id: "other-opp" })) as typeof fetch;

  try {
    await assert.rejects(
      getInlOpportunityExplanation("https://api.example.test", "expected-opp"),
      /inl_opportunity_identity_mismatch/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("INL opportunity explanation maps backend absence to an explicit unavailable code", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => response({ ok: false, error: "opportunity_not_found" })) as typeof fetch;

  try {
    await assert.rejects(
      getInlOpportunityExplanation("https://api.example.test", "missing-opp"),
      /inl_opportunity_not_found/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("INL opportunity explanation refuses an empty identity before making a request", async () => {
  const originalFetch = globalThis.fetch;
  let requested = false;
  globalThis.fetch = (async () => {
    requested = true;
    return response({});
  }) as typeof fetch;

  try {
    await assert.rejects(
      getInlOpportunityExplanation("https://api.example.test", " "),
      /inl_opportunity_identity_required/,
    );
    assert.equal(requested, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
