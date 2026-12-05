import { Platform } from 'react-native';

export type SecureStringOptions = {
  requireAuthentication?: boolean;
  authenticationPrompt?: string;
};

async function withNativeSecureStore<T>(fn: (mod: any) => Promise<T>): Promise<T> {
  const mod = require('expo-secure-store');
  return await fn(mod);
}

export async function getSecureString(key: string, options?: SecureStringOptions): Promise<string | null> {
  if (Platform.OS === 'web') {
    // Browser storage is not an acceptable persistence layer for operator credentials.
    return null;
  }

  const value = await withNativeSecureStore(async (SecureStore) => {
    const v = await SecureStore.getItemAsync(key, {
      requireAuthentication: !!options?.requireAuthentication,
      authenticationPrompt: options?.authenticationPrompt,
    });
    return v ?? null;
  });
  return value ?? null;
}

export async function setSecureString(key: string, value: string, options?: SecureStringOptions): Promise<void> {
  if (Platform.OS === 'web') {
    throw new Error('operator_secure_storage_unavailable_on_web');
  }

  await withNativeSecureStore(async (SecureStore) => {
    if (!value) {
      await SecureStore.deleteItemAsync(key);
      return;
    }
    await SecureStore.setItemAsync(key, value, {
      requireAuthentication: !!options?.requireAuthentication,
      authenticationPrompt: options?.authenticationPrompt,
    });
  });
}

export async function deleteSecureString(key: string): Promise<void> {
  if (Platform.OS === 'web') return;
  await withNativeSecureStore(async (SecureStore) => {
    await SecureStore.deleteItemAsync(key);
  });
}
