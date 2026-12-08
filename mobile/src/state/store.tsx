import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useContext, useEffect, useMemo, useReducer } from 'react';
import { fetchChains } from '../api/client';
import { guardedSelectChain } from '../api/guardedMutations';
import { guardMutation, type MutationGuardContext } from '../api/mutationGuard';
import { ENV } from '../config/env';
import { getSecureString } from '../utils/secureStore';
import { sanitizePersistedSettings } from './settingsPersistence';
import type { ThemeName } from '../utils/theme';

export type Role = 'operator' | 'read_only';

export type AppSettings = {
  onboarded: boolean;
  baseUrl: string;
  backendUrls: string[];
  premiumRpcReadUrls: string[];
  premiumRpcSendUrls: string[];
  premiumRpcPrivateUrls: string[];
  preferredLaunchMode: 'V1_ONLY' | 'V1_PLUS_STABLE_ALPHA' | 'STAGED_MULTI_STRATEGY' | 'FULL_MULTI_STRATEGY';
  adminKey: string;
  hasAdminKeySecure: boolean;
  role: Role;
  themeName: ThemeName;
  biometricsEnabled: boolean;
  chain: string;
  preset: string;
  autoTrading: boolean;
  gasMode: 'standard' | 'fast' | 'instant';
  sendMode: 'public' | 'private' | 'protected_rpc';
  autoReinvestEnabled: boolean;
  reinvestRate: number;
  minProfitAbs: string;
  minProfitBps: number;
  slippageBps: number;
  requireSimulation: boolean;
  antiFrontrun: boolean;
  brainMode: 'off' | 'shadow' | 'suggest' | 'auto';
  walletAddresses: string[];
  defaultWithdrawalDest: string;
  unitTokenAddress: string;
  baseBorrowAmount: string;
  maxBorrowAmount: string;
  activeChain?: string;
  ccDataSource?: 'backend' | 'mock';
  ccRefreshMs?: number;
};

const INITIAL_BACKENDS = ENV.defaultBackendUrl ? [ENV.defaultBackendUrl] : [];

const DEFAULTS: AppSettings = {
  onboarded: false,
  baseUrl: ENV.defaultBackendUrl,
  backendUrls: INITIAL_BACKENDS,
  premiumRpcReadUrls: [],
  premiumRpcSendUrls: [],
  premiumRpcPrivateUrls: [],
  preferredLaunchMode: 'V1_ONLY',
  adminKey: '',
  hasAdminKeySecure: false,
  role: 'read_only',
  themeName: 'cyan_ledger',
  biometricsEnabled: false,
  chain: ENV.defaultChain,
  preset: 'default',
  autoTrading: false,
  gasMode: 'standard',
  sendMode: 'public',
  autoReinvestEnabled: false,
  reinvestRate: 0,
  minProfitAbs: '0',
  minProfitBps: 0,
  slippageBps: 50,
  requireSimulation: false,
  antiFrontrun: false,
  brainMode: 'off',
  activeChain: undefined,
  walletAddresses: [],
  defaultWithdrawalDest: '',
  unitTokenAddress: '',
  baseBorrowAmount: '0',
  maxBorrowAmount: '0',
  ccDataSource: 'backend',
  ccRefreshMs: 4500,
};

type Action = { type: 'set'; patch: Partial<AppSettings> } | { type: 'reset' };

function reducer(state: AppSettings, action: Action): AppSettings {
  if (action.type === 'reset') return { ...DEFAULTS };
  if (action.type === 'set') return { ...state, ...action.patch };
  return state;
}

function parsePrivateRpcUrls(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((value): value is string => typeof value === 'string' && Boolean(value.trim()))
      .slice(0, 8);
  } catch {
    return [];
  }
}

type MultiChainInfo = { ok: boolean; active: string; chains: string[]; last_refresh_ms: number };

export type SessionState = {
  locked: boolean;
  armed: boolean;
};

const Ctx = createContext<{
  state: AppSettings;
  set: (patch: Partial<AppSettings>) => void;
  reset: () => void;
  session: SessionState;
  setSession: (patch: Partial<SessionState>) => void;
  unlockOperator: () => Promise<boolean>;
  lockOperator: () => Promise<void>;
  multichain: MultiChainInfo;
  refreshMultichain: () => Promise<void>;
  selectActiveChain: (chain: string, explicitConfirmation?: boolean) => Promise<void>;
  hydrated: boolean;
} | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(reducer, DEFAULTS);
  const [multichain, setMultichain] = React.useState<MultiChainInfo>({ ok: true, active: '', chains: [], last_refresh_ms: 0 });
  const [session, setSessionState] = React.useState<SessionState>({ locked: true, armed: false });
  const [hydrated, setHydrated] = React.useState<boolean>(false);

  function setSession(patch: Partial<SessionState>) {
    setSessionState((s) => ({ ...s, ...patch }));
  }

  async function unlockOperator(): Promise<boolean> {
    if (state.role !== 'operator') {
      setSessionState({ locked: false, armed: false });
      return true;
    }
    if (state.adminKey) {
      setSessionState((s) => ({ ...s, locked: false }));
      return true;
    }
    let key: string | null = null;
    try {
      key = await getSecureString(
        'victor.adminKey',
        state.biometricsEnabled
          ? { requireAuthentication: true, authenticationPrompt: 'Unlock x∆v operator key' }
          : undefined,
      );
    } catch {
      // A cancelled biometric prompt or unavailable secure store must fail closed.
      return false;
    }
    if (!key) {
      dispatch({ type: 'set', patch: { adminKey: '', hasAdminKeySecure: false } });
      return false;
    }
    dispatch({ type: 'set', patch: { adminKey: key, hasAdminKeySecure: true } });
    setSessionState((s) => ({ ...s, locked: false, armed: false }));
    return true;
  }

  async function lockOperator(): Promise<void> {
    setSessionState({ locked: true, armed: false });
    if (state.role === 'operator') {
      dispatch({ type: 'set', patch: { adminKey: '' } });
    }
  }

  async function refreshMultichain() {
    try {
      if (!state.baseUrl) throw new Error('no_base_url');
      const r = await fetchChains(state.baseUrl);
      const chains = (r?.chains ?? []).map((x: unknown) => String(x));
      const active = String(r?.active ?? state.activeChain ?? state.chain ?? '');
      setMultichain({ ok: !!r?.ok, active, chains, last_refresh_ms: Date.now() });
      dispatch({ type: 'set', patch: { activeChain: active } });
    } catch {
      const fallback = String(state.activeChain ?? state.chain ?? '');
      setMultichain({ ok: false, active: fallback, chains: fallback ? [fallback] : [], last_refresh_ms: Date.now() });
    }
  }

  async function selectActiveChain(chain: string, explicitConfirmation = false) {
    const c = String(chain || '').trim();
    if (!c || !state.baseUrl || state.role !== 'operator' || session.locked) return;

    const context: MutationGuardContext = {
      role: 'operator',
      locked: session.locked,
      adminKeyPresent: Boolean(state.adminKey?.trim()),
      backendReachable: Boolean(multichain.ok),
      backendLiveAuthority: false,
      explicitConfirmation,
    };
    const preflight = guardMutation('chain_control', context);
    if (!preflight.allowed) return;

    try {
      const r = await guardedSelectChain(state.baseUrl, c, state.adminKey, context);
      const active = String(r?.active ?? c);
      const remoteChains = r?.chains;
      const chains = Array.isArray(remoteChains)
        ? remoteChains.map((x: unknown) => String(x))
        : multichain.chains;
      setMultichain({ ok: !!r?.ok, active, chains, last_refresh_ms: Date.now() });
      dispatch({ type: 'set', patch: { activeChain: active, chain: active } });
    } catch {
      // Preserve last-known-good canonical chain state on mutation failure.
      setMultichain((current) => ({ ...current, ok: false, last_refresh_ms: Date.now() }));
    }
  }

  const api = useMemo(
    () => ({
      state,
      set: (patch: Partial<AppSettings>) => dispatch({ type: 'set', patch }),
      reset: () => dispatch({ type: 'reset' }),
      session,
      setSession,
      unlockOperator,
      lockOperator,
      multichain,
      refreshMultichain,
      selectActiveChain,
      hydrated,
    }),
    [state, session, multichain, hydrated],
  );

  useEffect(() => {
    (async () => {
      let patch: Partial<AppSettings> = {};
      try {
        const raw = await AsyncStorage.getItem('victor.settings');
        if (raw) {
          patch = sanitizePersistedSettings(JSON.parse(raw)) as Partial<AppSettings>;
          dispatch({ type: 'set', patch });
          try {
            await AsyncStorage.setItem('victor.settings', JSON.stringify(patch));
          } catch {
            // In-memory state is already sanitized; the normal persistence effect retries.
          }
        }
      } catch {}
      let privateRpcUrls: string[] = [];
      try {
        privateRpcUrls = parsePrivateRpcUrls(await getSecureString('victor.premiumRpcPrivateUrls'));
      } catch {
        privateRpcUrls = [];
      }
      patch = { ...patch, premiumRpcPrivateUrls: privateRpcUrls };
      dispatch({ type: 'set', patch: { premiumRpcPrivateUrls: privateRpcUrls } });
      const boot = { ...DEFAULTS, ...patch, adminKey: '' };
      if (boot.role === 'operator') {
        if (boot.biometricsEnabled) {
          let hasSecureKeyMarker = false;
          try {
            hasSecureKeyMarker = (await getSecureString('victor.adminKey.present')) === '1';
          } catch {
            hasSecureKeyMarker = false;
          }
          dispatch({ type: 'set', patch: { adminKey: '', hasAdminKeySecure: hasSecureKeyMarker } });
        } else {
          try {
            const key = await getSecureString('victor.adminKey');
            dispatch({
              type: 'set',
              patch: { adminKey: key ?? '', hasAdminKeySecure: Boolean(key) },
            });
          } catch {
            dispatch({ type: 'set', patch: { adminKey: '', hasAdminKeySecure: false } });
          }
        }
      } else {
        dispatch({ type: 'set', patch: { adminKey: '', hasAdminKeySecure: false } });
      }
      try {
        if (boot.activeChain || boot.chain) {
          const r = await fetchChains(boot.baseUrl);
          const chains = (r?.chains ?? []).map((x: unknown) => String(x));
          const active = String(r?.active ?? boot.activeChain ?? boot.chain ?? '');
          setMultichain({ ok: !!r?.ok, active, chains, last_refresh_ms: Date.now() });
          dispatch({ type: 'set', patch: { activeChain: active, chain: active } });
        }
      } catch {}
      setHydrated(true);
    })();
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    (async () => {
      try {
        const persist: AppSettings = { ...state, adminKey: '', premiumRpcPrivateUrls: [] };
        await AsyncStorage.setItem('victor.settings', JSON.stringify(persist));
      } catch {}
    })();
  }, [state, hydrated]);

  const value = useMemo(() => api, [api]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}