export function sanitizePersistedSettings(raw: unknown): Record<string, unknown> {
  const parsed = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
  return { ...parsed, adminKey: '' };
}
