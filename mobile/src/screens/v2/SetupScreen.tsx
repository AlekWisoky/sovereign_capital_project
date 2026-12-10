import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, View, Text, TextInput, Pressable, ScrollView, Switch } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useStore } from '../../state/store';
import { BrandHeader } from '../../components/v2/BrandHeader';
import { SurfaceCard } from '../../components/v2/SurfaceCard';
import { StatusBadge } from '../../components/v2/OperatorPrimitives';
import { LiveModeBanner } from '../../components/cc/LiveModeBanner';
import { SegmentedTabs } from '../../components/v2/SegmentedTabs';
import { getTheme, type ThemeName } from '../../utils/theme';
import { useTheme } from '../../utils/useTheme';
import { pageContentContainerStyle, pageShellStyle } from '../../utils/layout';
import { health, deployInfo, rpcPreferences, launchState, listPresets, gasPresets, adminState } from '../../api/client';
import { getMultichainSummary, getMultichainState, type MultichainSummaryResponse, type MultichainStateResponse } from '../../api/multichain';
import { guardedApplyPreset, guardedSaveRpcPreferences, guardedSelectChain, guardedSetLaunchMode, guardedSetSettings } from '../../api/guardedMutations';
import { sanitizeDiagnosticText } from '../../api/diagnosticSanitizer';
import { guardMutation, type MutationGuardContext } from '../../api/mutationGuard';
import { deleteSecureString, setSecureString } from '../../utils/secureStore';

const LAUNCH_MODES = ['V1_ONLY', 'V1_PLUS_STABLE_ALPHA', 'STAGED_MULTI_STRATEGY', 'FULL_MULTI_STRATEGY'] as const;
const ROLES = ['read_only', 'operator'] as const;
const THEMES = ['cyan_ledger', 'violet_pulse', 'matrix_emerald'] as const;
const GAS = ['standard', 'fast', 'instant'] as const;
const SEND = ['public', 'private', 'protected_rpc'] as const;
const BRAIN = ['off', 'shadow', 'suggest', 'auto'] as const;
const DATA_SOURCE = ['backend', 'mock'] as const;
const RISK = ['conservative', 'moderate', 'aggressive'] as const;

type Role = typeof ROLES[number];

function sanitizeUrl(value: string): string {
  return value.trim().replace(/\/$/, '');
}

function parseList(text: string): string[] {
  return text.split(/\n|,/).map((x) => x.trim()).filter(Boolean);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function displayBackendValue(value: unknown): string {
  if (typeof value === 'string' && value.trim()) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? 'YES' : 'NO';
  return '—';
}

function safeBackendError(error: unknown): string {
  const message = error instanceof Error ? error.message : 'backend_read_unavailable';
  return (sanitizeDiagnosticText(message) ?? 'backend_read_unavailable').replace(/https?:\/\/\S+/g, '[endpoint]').replace(/[\r\n]/g, ' ').slice(0, 120);
}

function FieldLabel({ title, subtitle }: { title: string; subtitle?: string }) {
  const theme = useTheme();
  return (
    <View style={{ marginBottom: 8 }}>
      <Text style={{ color: theme.colors.textMuted, fontSize: 12, fontWeight: '800', letterSpacing: 0.4 }}>{title}</Text>
      {subtitle ? <Text style={{ color: theme.colors.textFaint, marginTop: 4, fontSize: 12 }}>{subtitle}</Text> : null}
    </View>
  );
}

function Input(props: { value: string; onChangeText: (v: string) => void; placeholder?: string; multiline?: boolean; secureTextEntry?: boolean; keyboardType?: 'default' | 'numeric' | 'url'; }) {
  const theme = useTheme();
  return (
    <TextInput
      value={props.value}
      onChangeText={props.onChangeText}
      placeholder={props.placeholder}
      placeholderTextColor={theme.colors.textFaint}
      autoCapitalize="none"
      autoCorrect={false}
      multiline={props.multiline}
      secureTextEntry={props.secureTextEntry}
      keyboardType={props.keyboardType}
      style={{
        marginTop: 2,
        minHeight: props.multiline ? 72 : 48,
        paddingHorizontal: 12,
        paddingVertical: props.multiline ? 12 : 10,
        borderRadius: theme.radii.md,
        borderWidth: 1,
        borderColor: theme.colors.border,
        color: theme.colors.text,
        backgroundColor: theme.colors.surface1,
        fontFamily: 'monospace',
        textAlignVertical: props.multiline ? 'top' : 'center',
      }}
    />
  );
}

function ToggleLine({ title, subtitle, value, onValueChange }: { title: string; subtitle: string; value: boolean; onValueChange: (v: boolean) => void }) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingVertical: 10 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: theme.colors.text, fontWeight: '800' }}>{title}</Text>
        <Text style={{ color: theme.colors.textFaint, marginTop: 4, fontSize: 12 }}>{subtitle}</Text>
      </View>
      <Switch value={value} onValueChange={onValueChange} thumbColor={value ? theme.colors.cyan : theme.colors.border} trackColor={{ false: theme.colors.surface2, true: theme.glow.cyan }} />
    </View>
  );
}

export function SetupScreen() {
  const theme = useTheme();
  const { state, session, set, multichain, refreshMultichain } = useStore();

  const [baseUrl, setBaseUrl] = useState(state.baseUrl);
  const [adminKey, setAdminKey] = useState(state.adminKey);
  const [role, setRole] = useState<Role>(state.role);
  const [themeName, setThemeName] = useState<ThemeName>(state.themeName);
  const [status, setStatus] = useState('');
  const [backendReachable, setBackendReachable] = useState(false);
  const [backendSettingsLoaded, setBackendSettingsLoaded] = useState(false);
  const [backendSettings, setBackendSettings] = useState<Record<string, unknown> | null>(null);
  const [premiumRead, setPremiumRead] = useState((state.premiumRpcReadUrls ?? []).join('\n'));
  const [premiumSend, setPremiumSend] = useState((state.premiumRpcSendUrls ?? []).join('\n'));
  const [premiumPrivate, setPremiumPrivate] = useState((state.premiumRpcPrivateUrls ?? []).join('\n'));
  const [launchModeLocal, setLaunchModeLocal] = useState<typeof LAUNCH_MODES[number]>(state.preferredLaunchMode ?? 'V1_ONLY');
  const [launchInfo, setLaunchInfo] = useState<any>(null);
  const [presetList, setPresetList] = useState<string[]>([]);
  const [chain, setChainLocal] = useState(state.activeChain ?? state.chain ?? 'ethereum');
  const [preset, setPresetLocal] = useState(state.preset || 'default');
  const [gasMode, setGasMode] = useState<typeof GAS[number]>(state.gasMode);
  const [backendGasMode, setBackendGasMode] = useState<string | null>(null);
  const [sendMode, setSendMode] = useState<typeof SEND[number]>(state.sendMode);
  const [reinvestRate, setReinvestRate] = useState(String(state.reinvestRate));
  const [minProfitAbs, setMinProfitAbs] = useState(state.minProfitAbs);
  const [minProfitBps, setMinProfitBps] = useState(String(state.minProfitBps));
  const [slippageBps, setSlippageBps] = useState(String(state.slippageBps));
  const [requireSimulation, setRequireSimulation] = useState(state.requireSimulation);
  const [antiFrontrun, setAntiFrontrun] = useState(state.antiFrontrun);
  const [brainMode, setBrainMode] = useState<typeof BRAIN[number]>(state.brainMode);
  const [walletAddressesText, setWalletAddressesText] = useState((state.walletAddresses ?? []).join('\n'));
  const [defaultWithdrawalDest, setDefaultWithdrawalDest] = useState(state.defaultWithdrawalDest);
  const [unitTokenAddress, setUnitTokenAddress] = useState(state.unitTokenAddress);
  const [baseBorrowAmount, setBaseBorrowAmount] = useState(state.baseBorrowAmount);
  const [maxBorrowAmount, setMaxBorrowAmount] = useState(state.maxBorrowAmount);
  const [ccDataSource, setCcDataSource] = useState<typeof DATA_SOURCE[number]>(state.ccDataSource ?? 'mock');
  const [ccRefreshMs, setCcRefreshMs] = useState(String(state.ccRefreshMs ?? 4500));
  const [biometricsEnabled, setBiometricsEnabled] = useState(state.biometricsEnabled);
  const [riskTolerance, setRiskTolerance] = useState<typeof RISK[number]>('moderate');
  const [multiSummary, setMultiSummary] = useState<MultichainSummaryResponse | null>(null);
  const [multiSummaryOrigin, setMultiSummaryOrigin] = useState<string | null>(null);
  const [multiSummaryLoading, setMultiSummaryLoading] = useState(false);
  const [multiSummaryError, setMultiSummaryError] = useState<string | null>(null);
  const [multiState, setMultiState] = useState<MultichainStateResponse | null>(null);
  const [multiStateOrigin, setMultiStateOrigin] = useState<string | null>(null);
  const [multiStateLoading, setMultiStateLoading] = useState(false);
  const [multiStateError, setMultiStateError] = useState<string | null>(null);
  const multiSummaryRequestId = useRef(0);
  const multiStateRequestId = useRef(0);
  const backendSettingsRequestId = useRef(0);

  const safeBaseUrl = useMemo(() => sanitizeUrl(baseUrl), [baseUrl]);
  const isOperator = role === 'operator';
  const visibleMultiSummary = multiSummaryOrigin === safeBaseUrl ? multiSummary : null;
  const visibleMultiState = multiStateOrigin === safeBaseUrl ? multiState : null;

  useFocusEffect(
    useCallback(() => {
      let active = true;
      const requestId = ++multiSummaryRequestId.current;
      if (!safeBaseUrl) {
        setMultiSummaryLoading(false);
        setMultiSummaryError('backend_url_not_configured');
        return () => {
        active = false;
        if (requestId === multiSummaryRequestId.current) multiSummaryRequestId.current += 1;
      };
      }
      setMultiSummaryLoading(true);
      setMultiSummaryError(null);
      void getMultichainSummary(safeBaseUrl, isOperator ? adminKey.trim() || undefined : undefined)
        .then((summary) => {
          if (!active || requestId !== multiSummaryRequestId.current) return;
          setMultiSummary(summary);
          setMultiSummaryOrigin(safeBaseUrl);
        })
        .catch((error: unknown) => {
          if (active && requestId === multiSummaryRequestId.current) setMultiSummaryError(safeBackendError(error));
        })
        .finally(() => {
          if (active && requestId === multiSummaryRequestId.current) setMultiSummaryLoading(false);
        });
      return () => { active = false; };
    }, [safeBaseUrl, isOperator, adminKey]),
  );

  useFocusEffect(
    useCallback(() => {
      let active = true;
      const requestId = ++backendSettingsRequestId.current;
      if (!isOperator || !safeBaseUrl || !adminKey.trim()) {
        setBackendSettingsLoaded(false);
        return () => {
          active = false;
          if (requestId === backendSettingsRequestId.current) backendSettingsRequestId.current += 1;
        };
      }
      setBackendSettingsLoaded(false);
      void adminState(safeBaseUrl, adminKey.trim())
        .then((snapshot) => {
          if (!active || requestId !== backendSettingsRequestId.current) return;
          const settings = asRecord(snapshot.settings);
          const required = ['reinvest_rate', 'unit_token_address', 'base_borrow_amount', 'max_borrow_amount'];
          if (!required.every((key) => Object.prototype.hasOwnProperty.call(settings, key))) {
            throw new Error('backend_settings_snapshot_incomplete');
          }
          setBackendSettings(settings);
          setBackendSettingsLoaded(true);
        })
        .catch((error: unknown) => {
          if (active && requestId === backendSettingsRequestId.current) {
            setBackendSettingsLoaded(false);
            setBackendSettings(null);
            setStatus(`Backend capital settings read unavailable: ${safeBackendError(error)}`);
          }
        });
      return () => {
        active = false;
        if (requestId === backendSettingsRequestId.current) backendSettingsRequestId.current += 1;
      };
    }, [safeBaseUrl, isOperator, adminKey]),
  );

  useEffect(() => {
    multiSummaryRequestId.current += 1;
    multiStateRequestId.current += 1;
    setMultiSummaryLoading(false);
    setMultiSummaryError(null);
    setMultiState(null);
    setMultiStateOrigin(null);
    setMultiStateError(null);
    setMultiStateLoading(false);
  }, [safeBaseUrl]);

  async function refreshMultiSummary() {
    if (!safeBaseUrl) {
      setMultiSummaryError('backend_url_not_configured');
      return;
    }
    const requestId = ++multiSummaryRequestId.current;
    const requestOrigin = safeBaseUrl;
    setMultiSummaryLoading(true);
    setMultiSummaryError(null);
    try {
      const summary = await getMultichainSummary(requestOrigin, isOperator ? adminKey.trim() || undefined : undefined);
      if (requestId !== multiSummaryRequestId.current) return;
      setMultiSummary(summary);
      setMultiSummaryOrigin(requestOrigin);
    } catch (error) {
      if (requestId === multiSummaryRequestId.current) setMultiSummaryError(safeBackendError(error));
    } finally {
      if (requestId === multiSummaryRequestId.current) setMultiSummaryLoading(false);
    }
  }

  async function inspectMultiState() {
    if (!safeBaseUrl) {
      setMultiStateError('backend_url_not_configured');
      return;
    }
    const requestId = ++multiStateRequestId.current;
    const requestOrigin = safeBaseUrl;
    setMultiStateLoading(true);
    setMultiStateError(null);
    setMultiState(null);
    try {
      const snapshot = await getMultichainState(requestOrigin, isOperator ? adminKey.trim() || undefined : undefined);
      if (requestId !== multiStateRequestId.current) return;
      setMultiState(snapshot);
      setMultiStateOrigin(requestOrigin);
    } catch (error) {
      if (requestId === multiStateRequestId.current) setMultiStateError(safeBackendError(error));
    } finally {
      if (requestId === multiStateRequestId.current) setMultiStateLoading(false);
    }
  }

  const recentUrls = useMemo(() => {
    const seen = new Set<string>();
    return [safeBaseUrl, ...(state.backendUrls ?? [])].filter((x) => {
      const url = String(x || '').trim();
      if (!url || seen.has(url)) return false;
      seen.add(url);
      return true;
    });
  }, [safeBaseUrl, state.backendUrls]);

  function mutationContext(explicitConfirmation: boolean): MutationGuardContext {
    return {
      role: isOperator ? 'operator' : 'read_only',
      locked: Boolean(session.locked),
      adminKeyPresent: isOperator && Boolean(adminKey.trim()),
      backendReachable,
      backendLiveAuthority: false,
      explicitConfirmation,
    };
  }

  function confirmBackendSync(): Promise<boolean> {
    return new Promise((resolve) => {
      Alert.alert(
        'Confirm backend synchronization',
        'This will send the selected chain, premium RPC preferences, launch mode, and preset to the configured backend. Local-only profile changes remain local. Live authority is still disabled.',
        [
          { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
          { text: 'Confirm', style: 'default', onPress: () => resolve(true) },
        ],
        { cancelable: false },
      );
    });
  }

  useEffect(() => {
    let alive = true;
    async function boot() {
      if (!safeBaseUrl) {
        setBackendReachable(false);
        return;
      }
      try {
        await refreshMultichain();
      } catch {
        // keep local chain
      }
      try {
        const info = await launchState(safeBaseUrl, isOperator ? adminKey.trim() : undefined);
        if (!alive) return;
        if ((info as any)?.profile?.mode) setLaunchModeLocal(String((info as any).profile.mode) as typeof LAUNCH_MODES[number]);
        setLaunchInfo(info);
      } catch {
        if (!alive) return;
        setLaunchInfo(null);
      }
      try {
        const prefs = await listPresets(safeBaseUrl, isOperator ? adminKey.trim() : undefined);
        if (!alive) return;
        const items = Array.isArray((prefs as any)?.items) ? (prefs as any).items : Array.isArray((prefs as any)?.presets) ? (prefs as any).presets : [];
        const names = items.map((item: any) => typeof item === 'string' ? item : String(item?.name ?? item?.preset ?? '')).filter(Boolean);
        setPresetList(names.length ? names : ['default']);
      } catch {
        if (!alive) return;
        setPresetList(['default']);
      }
      if (!isOperator || !adminKey.trim()) return;
      try {
        const prefs = await rpcPreferences(safeBaseUrl, adminKey.trim());
        if (!alive) return;
        const read = Array.isArray((prefs as Record<string, unknown>)?.read) ? ((prefs as Record<string, unknown>).read as string[]) : [];
        const send = Array.isArray((prefs as Record<string, unknown>)?.send) ? ((prefs as Record<string, unknown>).send as string[]) : [];
        const priv = Array.isArray((prefs as Record<string, unknown>)?.private) ? ((prefs as Record<string, unknown>).private as string[]) : [];
        if (!premiumRead.trim() && read.length) setPremiumRead(read.join('\n'));
        if (!premiumSend.trim() && send.length) setPremiumSend(send.join('\n'));
        if (!premiumPrivate.trim() && priv.length) setPremiumPrivate(priv.join('\n'));
      } catch {
        // keep local fields
      }
    }
    void boot();
    return () => { alive = false; };
  }, [safeBaseUrl, isOperator, adminKey, refreshMultichain]);

  async function testConnection() {
    setStatus('Testing backend…');
    try {
      const h = await health(safeBaseUrl, isOperator ? adminKey.trim() : undefined);
      const info = await deployInfo(safeBaseUrl, isOperator ? adminKey.trim() : undefined);
      const mode = Boolean((info as Record<string, unknown>)?.public_mode) ? 'public_mode' : 'private_mode';
      setBackendReachable(true);
      let observedGasMode: string | null = null;
      try {
        const gas = await gasPresets(safeBaseUrl, isOperator ? adminKey.trim() : undefined);
        const value = String((gas as Record<string, unknown>)?.current_mode ?? '').trim().toLowerCase();
        if ((GAS as readonly string[]).includes(value)) {
          observedGasMode = value;
          setBackendGasMode(value);
        }
      } catch {
        setBackendGasMode(null);
      }
      setStatus('Connected · health=' + String((h as any)?.ok ?? true) + ' · ' + mode + ' · backend gas=' + (observedGasMode ?? 'unavailable'));
    } catch (e: unknown) {
      setBackendReachable(false);
      setStatus(e instanceof Error ? `Failed · ${e.message}` : `Failed · ${String(e)}`);
    }
  }

  function loadBackendCapitalSettings() {
    if (!backendSettingsLoaded || !backendSettings) return;
    setReinvestRate(String(backendSettings.reinvest_rate ?? 0));
    setUnitTokenAddress(String(backendSettings.unit_token_address ?? ''));
    setBaseBorrowAmount(String(backendSettings.base_borrow_amount ?? '0'));
    setMaxBorrowAmount(String(backendSettings.max_borrow_amount ?? '0'));
  }

  async function save() {
    const url = safeBaseUrl;
    const key = adminKey.trim();
    const backendUrls = [url, ...(state.backendUrls ?? [])].map((x) => String(x || '').trim()).filter(Boolean).filter((x, i, arr) => arr.indexOf(x) === i).slice(0, 8);
    const readUrls = parseList(premiumRead).slice(0, 8);
    const sendUrls = parseList(premiumSend).slice(0, 8);
    const privateUrls = parseList(premiumPrivate).slice(0, 8);
    const walletAddresses = parseList(walletAddressesText).slice(0, 12);

    const parsedReinvestRate = Number(reinvestRate);
    const normalizedUnitToken = unitTokenAddress.trim().toLowerCase();
    const normalizedBaseBorrow = baseBorrowAmount.trim() || '0';
    const normalizedMaxBorrow = maxBorrowAmount.trim() || '0';
    const reinvestRateChanged = parsedReinvestRate !== Number(state.reinvestRate ?? 0);
    const unitTokenChanged = normalizedUnitToken !== String(state.unitTokenAddress ?? '').trim().toLowerCase();
    const baseBorrowChanged = normalizedBaseBorrow !== (String(state.baseBorrowAmount ?? '0').trim() || '0');
    const maxBorrowChanged = normalizedMaxBorrow !== (String(state.maxBorrowAmount ?? '0').trim() || '0');
    const capitalSettingsChanged = reinvestRateChanged || unitTokenChanged || baseBorrowChanged || maxBorrowChanged;
    if (isOperator && capitalSettingsChanged && !backendSettingsLoaded) {
      setStatus('Backend settings readback is required before changing capital sizing controls.');
      return;
    }
    if (!Number.isInteger(parsedReinvestRate) || parsedReinvestRate < 0 || parsedReinvestRate > 100) {
      setStatus('Reinvest rate must be a whole percentage from 0 to 100.');
      return;
    }
    if (!/^\d+$/.test(normalizedBaseBorrow) || !/^\d+$/.test(normalizedMaxBorrow)) {
      setStatus('Base and maximum borrow amounts must be non-negative integer token units.');
      return;
    }
    if (normalizedUnitToken && !/^0x[a-f0-9]{40}$/.test(normalizedUnitToken)) {
      setStatus('Unit token address must be a valid 20-byte 0x address, or blank to disable asset-bound reinvestment.');
      return;
    }

    if (isOperator && !key) {
      setStatus('Operator setup requires an admin key. Select read-only mode if no operator credential is available.');
      return;
    }

    try {
      if (isOperator) {
        await setSecureString('victor.adminKey', key, biometricsEnabled
          ? { requireAuthentication: true, authenticationPrompt: 'Unlock x∆v operator key' }
          : undefined);
        // Non-secret marker allows hydration to show key presence without
        // prompting for a biometric-protected credential.
        await setSecureString('victor.adminKey.present', '1');
      } else {
        await deleteSecureString('victor.adminKey');
        await deleteSecureString('victor.adminKey.present');
      }
      if (privateUrls.length) {
        await setSecureString('victor.premiumRpcPrivateUrls', JSON.stringify(privateUrls));
      } else {
        await deleteSecureString('victor.premiumRpcPrivateUrls');
      }
    } catch (error: unknown) {
      setStatus(error instanceof Error ? `Secure credential storage failed · ${error.message}` : 'Secure credential storage failed.');
      return;
    }

    set({
      onboarded: true,
      baseUrl: url,
      backendUrls,
      premiumRpcReadUrls: readUrls,
      premiumRpcSendUrls: sendUrls,
      premiumRpcPrivateUrls: privateUrls,
      preferredLaunchMode: launchModeLocal,
      adminKey: isOperator ? key : '',
      hasAdminKeySecure: isOperator,
      role,
      themeName,
      biometricsEnabled,
      chain,
      activeChain: chain,
      preset,
      gasMode,
      sendMode,
      reinvestRate: parsedReinvestRate,
      minProfitAbs,
      minProfitBps: Number(minProfitBps) || 0,
      slippageBps: Number(slippageBps) || 0,
      requireSimulation,
      antiFrontrun,
      brainMode,
      walletAddresses,
      defaultWithdrawalDest,
      unitTokenAddress,
      baseBorrowAmount,
      maxBorrowAmount,
      ccDataSource,
      ccRefreshMs: Math.max(1500, Number(ccRefreshMs) || 4500),
    });

    if (!isOperator || !key || !url) {
      setStatus('Saved locally. Backend synchronization requires operator role, admin key, and backend URL.');
      return;
    }

    setStatus('Checking backend before synchronization…');
    try {
      await health(url, key);
      await deployInfo(url, key);
      setBackendReachable(true);
    } catch (e: unknown) {
      setBackendReachable(false);
      setStatus(e instanceof Error ? `Saved locally · backend unreachable · ${e.message}` : `Saved locally · backend unreachable · ${String(e)}`);
      return;
    }

    const preflight = mutationContext(false);
    const checks = [
      guardMutation('chain_control', preflight),
      guardMutation('settings', preflight),
      guardMutation('launch_control', preflight),
    ];
    const denied = checks.find((result) => !result.allowed);
    if (denied && !denied.allowed && denied.reasonCode !== 'explicit_confirmation_required') {
      setStatus(`Saved locally · backend sync denied · ${denied.reasonCode}`);
      return;
    }

    if (!(await confirmBackendSync())) {
      setStatus('Saved locally. Backend synchronization cancelled.');
      return;
    }

    const context = mutationContext(true);
    try {
      await guardedSelectChain(url, chain, key, context);
      await guardedSaveRpcPreferences(url, { read: readUrls, send: sendUrls, private: privateUrls }, key, context);
      const settingsPatch: Record<string, unknown> = { gas_mode: gasMode };
      if (reinvestRateChanged) settingsPatch.reinvest_rate = parsedReinvestRate;
      if (unitTokenChanged) settingsPatch.unit_token_address = normalizedUnitToken;
      if (baseBorrowChanged) settingsPatch.base_borrow_amount = normalizedBaseBorrow;
      if (maxBorrowChanged) settingsPatch.max_borrow_amount = normalizedMaxBorrow;
      const settingsUpdate = await guardedSetSettings(url, settingsPatch, key, context);
      if (settingsUpdate.ok !== true) {
        throw new Error(String(settingsUpdate.reason_code ?? settingsUpdate.error ?? 'capital_settings_update_rejected'));
      }
      const settingsReadback = (settingsUpdate.settings ?? {}) as Record<string, unknown>;
      if (
        (reinvestRateChanged && Number(settingsReadback.reinvest_rate) !== parsedReinvestRate)
        || (unitTokenChanged && String(settingsReadback.unit_token_address ?? '').trim().toLowerCase() !== normalizedUnitToken)
        || (baseBorrowChanged && String(settingsReadback.base_borrow_amount ?? '0') !== normalizedBaseBorrow)
        || (maxBorrowChanged && String(settingsReadback.max_borrow_amount ?? '0') !== normalizedMaxBorrow)
      ) {
        throw new Error('capital_settings_sync_mismatch');
      }
      setBackendSettings(settingsReadback);
      setBackendSettingsLoaded(true);
      const gasReadback = await gasPresets(url, key);
      const observedGasMode = String((gasReadback as Record<string, unknown>)?.current_mode ?? '').trim().toLowerCase();
      if (observedGasMode !== gasMode) {
        throw new Error('gas_mode_sync_mismatch');
      }
      setBackendGasMode(observedGasMode);
      await guardedSetLaunchMode(url, launchModeLocal, key, context);
      if (preset) await guardedApplyPreset(url, chain, preset, key, context);
      const readiness = (settingsReadback.reinvestment_status as Record<string, unknown> | undefined)?.reason_code;
      setStatus(`Saved and synchronized. Reinvestment readiness: ${String(readiness ?? 'unknown')}. Live authority remains disabled.`);
    } catch (e: unknown) {
      setStatus(e instanceof Error ? `Saved locally · backend sync pending · ${e.message}` : `Saved locally · backend sync pending · ${String(e)}`);
    }
  }

  return (
    <ScrollView style={pageShellStyle(theme)} contentContainerStyle={pageContentContainerStyle(theme, 36)}>
      <BrandHeader title="x∆v" subtitle="Sovereign Capital · Installable operator setup" />

      <LiveModeBanner mode={ccDataSource === 'backend' ? 'backend-mock' : 'demo'} sourceLabel={safeBaseUrl || 'Not configured'} note="Choose backend mode for live governance and execution visibility. Demo/mock mode keeps the app deterministic for walkthroughs and UI validation." />

      <View style={{ height: theme.spacing.lg }} />
      <SurfaceCard glow="violet">
        <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Backend + Identity</Text>
        <Text style={{ color: theme.colors.textMuted, marginTop: 6, ...theme.typography.body }}>The mobile operator console connects to the configured backend URL. Test verifies reachability before any backend synchronization; the backend remains the source of truth for execution, capital, and governance state.</Text>

        <View style={{ marginTop: theme.spacing.md }}>
          <FieldLabel title="Backend base URL" subtitle="Primary VPS, Render service, or tunnel URL for the x∆v backend. This is the endpoint the mobile client uses." />
          <Input value={baseUrl} onChangeText={(value) => { setBaseUrl(value); setBackendReachable(false); }} placeholder="https://your-vps.example" keyboardType="url" />
        </View>

        {recentUrls.length ? (
          <View style={{ marginTop: theme.spacing.md }}>
            <FieldLabel title="Saved backends" />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              {recentUrls.map((url) => (
                <Pressable key={url} onPress={() => { setBaseUrl(url); setBackendReachable(false); }} style={{ paddingVertical: 8, paddingHorizontal: 10, borderRadius: theme.radii.pill, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
                  <Text style={{ color: theme.colors.textMuted, fontSize: 12, fontWeight: '800' }}>{url}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        <View style={{ marginTop: theme.spacing.md }}>
          <FieldLabel title="Backend connection status" subtitle={backendReachable ? 'Reachability verified by a successful backend health/deploy-info read.' : 'Not verified. Test the configured URL before backend synchronization.'} />
          <Text style={{ color: backendReachable ? theme.colors.cyan : theme.colors.textFaint, fontWeight: '900' }}>{backendReachable ? 'REACHABLE' : 'UNVERIFIED'}</Text>
        </View>

        <View style={{ marginTop: theme.spacing.md }}>
          <FieldLabel title="Role" subtitle="Operator can mutate state. Read-only shows the same context, but controls stay locked." />
          <SegmentedTabs options={ROLES} value={role} onChange={setRole} />
        </View>

        {isOperator ? (
          <View style={{ marginTop: theme.spacing.md }}>
            <FieldLabel title="Admin key" subtitle="Saved to native device secure storage, never AsyncStorage. Operator-key persistence is disabled in web preview." />
            <Input value={adminKey} onChangeText={setAdminKey} placeholder="operator admin key" secureTextEntry />
          </View>
        ) : null}

        <View style={{ marginTop: theme.spacing.sm }}>
          <ToggleLine title="Biometric unlock" subtitle="Require device authentication when unlocking operator control." value={biometricsEnabled} onValueChange={setBiometricsEnabled} />
        </View>
      </SurfaceCard>

      <View style={{ height: theme.spacing.lg }} />
      <SurfaceCard glow="cyan">
        <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Launch + Multi-Chain</Text>
        <Text style={{ color: theme.colors.textMuted, marginTop: 6, ...theme.typography.body }}>V1-first rollout remains the safety baseline. Use launch mode and readiness data to expand only when the backend says the family is ready.</Text>

        <View style={{ marginTop: theme.spacing.md }}>
          <FieldLabel title="Preferred launch mode" subtitle="Persisted locally and synchronized to backend only after explicit operator confirmation." />
          <View style={{ gap: 10 }}>
            {LAUNCH_MODES.map((mode) => {
              const active = launchModeLocal === mode;
              return (
                <Pressable key={mode} onPress={() => setLaunchModeLocal(mode)} style={{ paddingVertical: 12, paddingHorizontal: 12, borderRadius: theme.radii.md, borderWidth: 1, borderColor: active ? theme.colors.cyan : theme.colors.border, backgroundColor: active ? theme.colors.surface2 : theme.colors.surface1 }}>
                  <Text style={{ color: active ? theme.colors.text : theme.colors.textMuted, fontWeight: '900' }}>{mode.replace(/_/g, ' ')}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {launchInfo?.recommended_next_family ? (
          <View style={{ marginTop: theme.spacing.md, padding: 12, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
            <Text style={{ color: theme.colors.text, fontWeight: '900' }}>Recommended next family</Text>
            <Text style={{ color: theme.colors.cyan, fontWeight: '900', marginTop: 4 }}>{String(launchInfo.recommended_next_family).replace(/_/g, ' ')}</Text>
            <Text style={{ color: theme.colors.textFaint, marginTop: 6 }}>{Array.isArray(launchInfo.reasons) ? launchInfo.reasons.join(' · ') : 'Awaiting launch summary.'}</Text>
          </View>
        ) : null}

        <View style={{ marginTop: theme.spacing.md }}>
          <FieldLabel title="Active chain" subtitle="Matches the backend multichain controller when available." />
          <SegmentedTabs options={((multichain.chains?.length ? multichain.chains : [chain]) as readonly string[])} value={chain} onChange={(next) => setChainLocal(next)} />
        </View>

        <View style={{ marginTop: theme.spacing.md, padding: 12, borderRadius: theme.radii.lg, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <Text style={{ color: theme.colors.text, fontWeight: '900' }}>Multichain runtime summary</Text>
            <Pressable onPress={() => void refreshMultiSummary()} disabled={multiSummaryLoading} accessibilityRole="button" accessibilityLabel="Refresh multichain summary">
              <Text style={{ color: theme.colors.cyan, fontWeight: '900' }}>{multiSummaryLoading ? 'Refreshing…' : 'Refresh'}</Text>
            </Pressable>
          </View>
          {multiSummaryError ? <Text style={{ color: theme.colors.warn, marginTop: 8 }}>Summary unavailable · {multiSummaryError}</Text> : null}
          {visibleMultiSummary ? (
            <>
              <Text style={{ color: theme.colors.textFaint, marginTop: 8, ...theme.typography.mono }}>
                Active backend chain: {visibleMultiSummary.active} · {visibleMultiSummary.summaryContract.readModel}
              </Text>
              {Object.entries(visibleMultiSummary.chains).map(([name, summary]) => {
                const status = summary.ok === true ? 'AVAILABLE' : summary.ok === false ? 'UNAVAILABLE' : 'STATUS NOT REPORTED';
                const tone = summary.ok === true ? 'confirmed' : summary.ok === false ? 'unavailable' : 'pending';
                const metrics = asRecord(summary.metrics);
                const counters = ['opportunities', 'attempted', 'succeeded', 'failed']
                  .filter((key) => metrics[key] !== undefined)
                  .map((key) => `${key}: ${displayBackendValue(metrics[key])}`)
                  .join(' · ');
                return (
                  <View key={name} style={{ marginTop: 10, paddingTop: 9, borderTopWidth: 1, borderTopColor: theme.colors.border }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <Text style={{ color: theme.colors.text, fontWeight: '800' }}>{name}{name === visibleMultiSummary.active ? ' · ACTIVE' : ''}</Text>
                      <StatusBadge tone={tone} label={status} />
                    </View>
                    {counters ? <Text style={{ color: theme.colors.textFaint, marginTop: 5 }}>{counters}</Text> : null}
                    {typeof summary.error === 'string' ? <Text style={{ color: theme.colors.warn, marginTop: 5 }}>{safeBackendError(summary.error)}</Text> : null}
                  </View>
                );
              })}
            </>
          ) : !multiSummaryLoading && !multiSummaryError ? (
            <Text style={{ color: theme.colors.textFaint, marginTop: 8 }}>No multichain summary has been returned by this backend.</Text>
          ) : null}
          <Pressable onPress={() => void inspectMultiState()} disabled={multiStateLoading} accessibilityRole="button" accessibilityLabel="Inspect multichain snapshots" style={{ marginTop: 12, paddingVertical: 10, borderRadius: theme.radii.md, backgroundColor: theme.colors.surface2, alignItems: 'center' }}>
            <Text style={{ color: theme.colors.text, fontWeight: '900' }}>{multiStateLoading ? 'Inspecting snapshots…' : 'Inspect per-chain snapshots'}</Text>
          </Pressable>
          {multiStateError ? <Text style={{ color: theme.colors.warn, marginTop: 8 }}>Snapshot inspection unavailable · {multiStateError}</Text> : null}
          {visibleMultiState ? Object.entries(visibleMultiState.chains).map(([name, snapshot]) => (
            <View key={name} style={{ marginTop: 8, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <Text style={{ color: theme.colors.textMuted, flex: 1 }}>{name}</Text>
              <StatusBadge
                tone={snapshot.ok === true ? 'confirmed' : snapshot.ok === false ? 'unavailable' : 'pending'}
                label={snapshot.ok === true ? 'SNAPSHOT AVAILABLE' : snapshot.ok === false ? 'SNAPSHOT FAILED' : 'SNAPSHOT RECEIVED'}
              />
              {typeof snapshot.error === 'string' ? <Text style={{ color: theme.colors.warn, flex: 1 }}>{safeBackendError(snapshot.error)}</Text> : null}
            </View>
          )) : null}
          <Text style={{ color: theme.colors.textFaint, marginTop: 8 }}>Summary is a read-only backend observation. Snapshot inspection is on demand because it returns full per-chain snapshots. Chain selection does not grant execution or live authority.</Text>
        </View>

        <View style={{ marginTop: theme.spacing.md }}>
          <FieldLabel title="Preset" subtitle="Backend preset bundle to apply only after explicit confirmation; presets may include auto_start=true." />
          <SegmentedTabs options={((presetList.length ? presetList : ['default']) as readonly string[])} value={preset} onChange={(next) => setPresetLocal(next)} />
        </View>
      </SurfaceCard>

      <View style={{ height: theme.spacing.lg }} />
      <SurfaceCard glow="none">
        <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Execution Profile</Text>
        <Text style={{ color: theme.colors.textMuted, marginTop: 6, ...theme.typography.body }}>Gas preset changes are sent through the guarded backend settings route and read back before synchronization is reported. Auto execution authority is controlled separately by the Command Center and backend admission policy.</Text>

        <View style={{ marginTop: theme.spacing.md, padding: 12, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
          <FieldLabel title="Autonomous execution authority" />
          <Text style={{ color: theme.colors.textMuted, ...theme.typography.body }}>Controlled in Home / Command Center from backend-reported state. This setup profile cannot enable Auto trading; backend live-authority and admission gates remain mandatory.</Text>
        </View>

        <View style={{ marginTop: theme.spacing.md }}>
          <FieldLabel title="Backend gas preset" subtitle={"Current backend value: " + (backendGasMode ?? "not checked") + " · Save Setup writes and verifies this setting."} />
          <SegmentedTabs options={GAS} value={gasMode} onChange={setGasMode} />
        </View>

        <View style={{ marginTop: theme.spacing.md }}>
          <FieldLabel title="Send mode" subtitle="Local ticket preference only; backend send overrides remain governed in Command Center." />
          <SegmentedTabs options={SEND} value={sendMode} onChange={setSendMode} />
        </View>

        <View style={{ marginTop: theme.spacing.md }}>
          <FieldLabel title="Brain mode" subtitle="Off/shadow/suggest/auto is a mobile preference; backend remains authoritative." />
          <SegmentedTabs options={BRAIN} value={brainMode} onChange={setBrainMode} />
        </View>

        <ToggleLine title="Require simulation" subtitle="Do not send operator-triggered actions without a simulation requirement in posture." value={requireSimulation} onValueChange={setRequireSimulation} />
        <ToggleLine title="Anti-frontrun" subtitle="Preserve protected route posture and operator awareness around competition-sensitive flows." value={antiFrontrun} onValueChange={setAntiFrontrun} />
        <Text style={{ color: theme.colors.textMuted, marginTop: theme.spacing.sm, fontSize: 12 }}>Auto-reinvestment is enabled or disabled from Command Center → Governance Rules. This screen configures its rate and unit-token basis; a positive rate alone does not authorize reinvestment.</Text>

        <View style={{ flexDirection: 'row', gap: 10, marginTop: theme.spacing.md }}>
          <View style={{ flex: 1 }}>
            <FieldLabel title="Reinvest rate %" subtitle="Percentage of net settled profit, in the configured unit token. 0 disables reinvestment." />
            <Input value={reinvestRate} onChangeText={setReinvestRate} keyboardType="numeric" />
          </View>
          <View style={{ flex: 1 }}>
            <FieldLabel title="Min profit abs" />
            <Input value={minProfitAbs} onChangeText={setMinProfitAbs} keyboardType="numeric" />
          </View>
        </View>

        <View style={{ flexDirection: 'row', gap: 10, marginTop: theme.spacing.md }}>
          <View style={{ flex: 1 }}>
            <FieldLabel title="Min profit bps" />
            <Input value={minProfitBps} onChangeText={setMinProfitBps} keyboardType="numeric" />
          </View>
          <View style={{ flex: 1 }}>
            <FieldLabel title="Slippage bps" />
            <Input value={slippageBps} onChangeText={setSlippageBps} keyboardType="numeric" />
          </View>
        </View>
      </SurfaceCard>

      <View style={{ height: theme.spacing.lg }} />
      <SurfaceCard glow="violet">
        <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Capital + Treasury</Text>
        <Text style={{ color: theme.colors.textMuted, marginTop: 6, ...theme.typography.body }}>These fields configure the human-facing treasury profile: wallet destinations, unit token, borrow sizing, and refresh/data-source preferences.</Text>

        <View style={{ flexDirection: 'row', gap: 10, marginTop: theme.spacing.md }}>
          <View style={{ flex: 1 }}>
            <FieldLabel title="Base borrow amount" />
            <Input value={baseBorrowAmount} onChangeText={setBaseBorrowAmount} keyboardType="numeric" />
          </View>
          <View style={{ flex: 1 }}>
            <FieldLabel title="Max borrow amount" subtitle="Hard upper bound in raw unit-token units. 0 means no explicit Bankroll cap." />
            <Input value={maxBorrowAmount} onChangeText={setMaxBorrowAmount} keyboardType="numeric" />
          </View>
        </View>

        <View style={{ marginTop: theme.spacing.md }}>
          <FieldLabel title="Wallet addresses" subtitle="Saved recipient or treasury addresses, one per line." />
          <Input value={walletAddressesText} onChangeText={setWalletAddressesText} multiline placeholder="0x...\n0x..." />
        </View>

        <View style={{ marginTop: theme.spacing.md }}>
          <FieldLabel title="Default withdrawal destination" />
          <Input value={defaultWithdrawalDest} onChangeText={setDefaultWithdrawalDest} placeholder="0x..." />
        </View>

        <View style={{ marginTop: theme.spacing.md }}>
          <FieldLabel title="Reinvestment unit token address" subtitle="Only settled receipts whose input token matches this address contribute to the reinvestment balance." />
          <Input value={unitTokenAddress} onChangeText={setUnitTokenAddress} placeholder="0x..." />
        </View>
        {backendSettingsLoaded && backendSettings ? (
          <View style={{ marginTop: theme.spacing.sm, padding: 10, borderRadius: theme.radii.md, backgroundColor: theme.colors.surface1, borderWidth: 1, borderColor: theme.colors.border }}>
            <Text style={{ color: theme.colors.textMuted, fontSize: 12 }}>
              Backend readback · rate {displayBackendValue(backendSettings.reinvest_rate)}% · base {displayBackendValue(backendSettings.base_borrow_amount)} · max {displayBackendValue(backendSettings.max_borrow_amount)} · unit {displayBackendValue(backendSettings.unit_token_address)}
            </Text>
            <Pressable onPress={loadBackendCapitalSettings} style={{ marginTop: 8, alignSelf: 'flex-start', paddingVertical: 6, paddingHorizontal: 10, borderRadius: theme.radii.pill, borderWidth: 1, borderColor: theme.colors.border }}>
              <Text style={{ color: theme.colors.cyan, fontSize: 12, fontWeight: '800' }}>Load backend values into form</Text>
            </Pressable>
          </View>
        ) : (
          <Text style={{ color: theme.colors.textFaint, fontSize: 12, marginTop: 8 }}>Backend capital settings readback is unavailable; capital sizing changes are disabled until backend state can be verified.</Text>
        )}

        <View style={{ marginTop: theme.spacing.md }}>
          <FieldLabel title="Command center data source" subtitle="Backend uses live contract APIs. Mock keeps the operator UI deterministic when backend is unavailable." />
          <SegmentedTabs options={DATA_SOURCE} value={ccDataSource} onChange={setCcDataSource} />
        </View>

        <View style={{ marginTop: theme.spacing.md }}>
          <FieldLabel title="Refresh interval ms" />
          <Input value={ccRefreshMs} onChangeText={setCcRefreshMs} keyboardType="numeric" />
        </View>
      </SurfaceCard>

      <View style={{ height: theme.spacing.lg }} />
      <SurfaceCard glow="none">
        <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Theme + Operator View</Text>
        <Text style={{ color: theme.colors.textMuted, marginTop: 6, ...theme.typography.body }}>Choose a visual language that still reads like a sovereign operations console rather than a retail dashboard.</Text>

        <View style={{ flexDirection: 'row', gap: 10, marginTop: theme.spacing.md, flexWrap: 'wrap' }}>
          {THEMES.map((name) => {
            const active = themeName === name;
            const preview = getTheme(name);
            return (
              <Pressable key={name} onPress={() => setThemeName(name)} style={{ flexBasis: '31%', flexGrow: 1, padding: 12, borderRadius: theme.radii.md, borderWidth: 1, borderColor: active ? preview.colors.cyan : theme.colors.border, backgroundColor: preview.colors.surface0 }}>
                <Text style={{ color: preview.colors.text, fontWeight: '900' }}>{name.replace(/_/g, ' ')}</Text>
                <Text style={{ color: preview.colors.textMuted, fontSize: 12, marginTop: 4 }}>accent {preview.colors.cyan}</Text>
              </Pressable>
            );
          })}
        </View>

        <View style={{ marginTop: theme.spacing.md }}>
          <FieldLabel title="Operator risk framing" subtitle="Used only as a local preference for guidance copy in the current mobile layer." />
          <SegmentedTabs options={RISK} value={riskTolerance} onChange={setRiskTolerance} />
        </View>
      </SurfaceCard>

      <View style={{ height: theme.spacing.lg }} />
      <SurfaceCard glow="violet">
        <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Premium Routing Endpoints</Text>
        <Text style={{ color: theme.colors.textMuted, marginTop: 6, ...theme.typography.body }}>Optional premium read, send, and private RPC endpoints. Add the provider URLs supplied by your premium RPC provider; these values are stored as backend routing preferences and never bypass governance or execution guards.</Text>

        <View style={{ marginTop: theme.spacing.md }}>
          <FieldLabel title="Premium read RPCs" subtitle="Provider endpoint(s) for reads, one per line." />
          <Input value={premiumRead} onChangeText={setPremiumRead} multiline placeholder="https://read-rpc-1.example" keyboardType="url" />
        </View>
        <View style={{ marginTop: theme.spacing.md }}>
          <FieldLabel title="Premium send RPCs" subtitle="Provider endpoint(s) for transaction submission, one per line." />
          <Input value={premiumSend} onChangeText={setPremiumSend} multiline placeholder="https://send-rpc-1.example" keyboardType="url" />
        </View>
        <View style={{ marginTop: theme.spacing.md }}>
          <FieldLabel title="Premium private / bundle RPCs" subtitle="Provider endpoint(s) for private transaction or bundle routing, one per line." />
          <Input value={premiumPrivate} onChangeText={setPremiumPrivate} multiline placeholder="https://private-rpc-1.example" keyboardType="url" />
        </View>
        <Text style={{ color: theme.colors.textFaint, marginTop: theme.spacing.md, fontSize: 12 }}>Contact the RPC provider separately for endpoint URLs, authentication requirements, rate limits, and private-routing eligibility. Do not paste provider secrets into these fields.</Text>
      </SurfaceCard>

      <View style={{ height: theme.spacing.lg }} />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Pressable onPress={() => void testConnection()} style={{ flex: 1, paddingVertical: 14, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1, alignItems: 'center' }}>
          <Text style={{ color: theme.colors.textMuted, fontWeight: '900' }}>Test</Text>
        </Pressable>
        <Pressable onPress={() => void save()} style={{ flex: 1, paddingVertical: 14, borderRadius: theme.radii.md, backgroundColor: theme.colors.cyan, alignItems: 'center' }}>
          <Text style={{ color: theme.colors.bg0, fontWeight: '900' }}>Save Setup</Text>
        </Pressable>
      </View>

      {status ? <Text style={{ color: theme.colors.textMuted, marginTop: theme.spacing.md, fontSize: 12, fontFamily: 'monospace' }}>{status}</Text> : null}
    </ScrollView>
  );
}
