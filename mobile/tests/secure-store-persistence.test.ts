import assert from "node:assert/strict";
import test from "node:test";

import { sanitizePersistedSettings } from "../src/state/settingsPersistence";

test("legacy plaintext operator keys are discarded before settings hydration", () => {
  const sanitized = sanitizePersistedSettings({
    adminKey: "legacy-plaintext-admin-secret",
    role: "operator",
    baseUrl: "https://api.example.test",
    hasAdminKeySecure: true,
  });

  assert.equal(sanitized.adminKey, "");
  assert.equal(sanitized.role, "operator");
  assert.equal(sanitized.baseUrl, "https://api.example.test");
  assert.equal(sanitized.hasAdminKeySecure, true);
  assert.equal(JSON.stringify(sanitized).includes("legacy-plaintext-admin-secret"), false);
});

test("invalid persisted settings never introduce an operator credential", () => {
  assert.deepEqual(sanitizePersistedSettings(null), { adminKey: "" });
  assert.deepEqual(sanitizePersistedSettings(["not", "settings"]), { adminKey: "" });
});
