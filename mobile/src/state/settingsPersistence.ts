export function sanitizePersistedSettings(raw: unknown): Record<string, unknown> {
  const parsed = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
  // Private RPC URLs may contain provider credentials; they are stored only
  // through the platform secure store and must never survive AsyncStorage writes.
  const { autoReinvestEnabled: _legacyLocalToggle, ...safe } = parsed;
  return { ...safe, adminKey: '', hasAdminKeySecure: false, premiumRpcPrivateUrls: [] };
}
