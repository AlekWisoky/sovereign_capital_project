export function purgePrefixedStorageKeys(
  storage: Pick<Storage, 'length' | 'key' | 'removeItem'>,
  prefix: string,
): void {
  const matchingKeys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key?.startsWith(prefix)) matchingKeys.push(key);
  }
  for (const key of matchingKeys) {
    try {
      storage.removeItem(key);
    } catch {
      // Continue purging other namespaced secrets if one browser key is unavailable.
    }
  }
}
