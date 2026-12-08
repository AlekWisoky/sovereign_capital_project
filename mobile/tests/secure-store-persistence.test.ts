import assert from "node:assert/strict";
import test from "node:test";

import { sanitizePersistedSettings } from "../src/state/settingsPersistence";
import { purgePrefixedStorageKeys } from "../src/utils/legacyWebSecureStorage";

test("legacy plaintext operator keys are discarded before settings hydration", () => {
  const sanitized = sanitizePersistedSettings({
    adminKey: "legacy-plaintext-admin-secret",
    role: "operator",
    baseUrl: "https://api.example.test",
    hasAdminKeySecure: true,
    premiumRpcPrivateUrls: ["https://rpc.example.test/key=legacy-secret"],
  });

  assert.equal(sanitized.adminKey, "");
  assert.equal(sanitized.role, "operator");
  assert.equal(sanitized.baseUrl, "https://api.example.test");
  assert.equal(sanitized.hasAdminKeySecure, false);
  assert.deepEqual(sanitized.premiumRpcPrivateUrls, []);
  assert.equal(JSON.stringify(sanitized).includes("legacy-plaintext-admin-secret"), false);
});

test("invalid persisted settings never introduce an operator credential", () => {
  assert.deepEqual(sanitizePersistedSettings(null), { adminKey: "", hasAdminKeySecure: false, premiumRpcPrivateUrls: [] });
  assert.deepEqual(sanitizePersistedSettings(["not", "settings"]), { adminKey: "", hasAdminKeySecure: false, premiumRpcPrivateUrls: [] });
});


test("legacy browser secure-storage purge removes every namespaced secret and preserves unrelated keys", () => {
  const values = new Map<string, string>([
    ["xdv.secure.victor.adminKey", "legacy-admin-secret"],
    ["xdv.secure.victor.premiumRpcPrivateUrls", "legacy-provider-secret"],
    ["theme", "cyan"],
  ]);
  const storage = {
    get length() { return values.size; },
    key(index: number) { return Array.from(values.keys())[index] ?? null; },
    removeItem(key: string) { values.delete(key); },
  };

  purgePrefixedStorageKeys(storage, "xdv.secure.");

  assert.deepEqual(Array.from(values.entries()), [["theme", "cyan"]]);
});


test("persisted operator secrets and availability hints are always removed", () => {
  const sanitized = sanitizePersistedSettings({
    adminKey: "plaintext-admin-secret",
    hasAdminKeySecure: true,
    premiumRpcPrivateUrls: ["https://provider.example.test/rpc?key=plaintext-provider-secret"],
  });

  assert.equal(sanitized.adminKey, "");
  assert.equal(sanitized.hasAdminKeySecure, false);
  assert.deepEqual(sanitized.premiumRpcPrivateUrls, []);
});
