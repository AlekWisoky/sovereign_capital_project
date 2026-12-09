import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "react-native";
import type { CommandCenterSnapshot, ControlPatch, ExplainResponse } from "./types";
import { createBackendCommandCenterProvider, createMockCommandCenterProvider } from "./provider";
import { useStore } from "../state/store";
import { guardMutation, mutationKindForSettingsPatch } from "../api/mutationGuard";
import {
  Reconciler,
  type ReconciliationState,
} from "../api/reconciliation";
import { VictorSummaryWS, type SummaryData } from "../api/wsSummary";
import { combineDataFreshness, type CanonicalSystemSnapshot } from "../domain/canonical";

export type DataSource = "backend" | "mock";

type CommandCenterValue = {
  snapshot: CommandCenterSnapshot | null;
  reconciliation: ReconciliationState<CommandCenterSnapshot>;
  canonicalSnapshot: CanonicalSystemSnapshot | null;
  canonicalReconciliation: ReconciliationState<CanonicalSystemSnapshot>;
  canonicalFreshness: CanonicalSystemSnapshot["freshness"];
  canonicalLoading: boolean;
  canonicalError: string;
  /** Advisory realtime summary only; canonical command-center truth remains polling. */
  realtimeSummary: ReconciliationState<SummaryData>;
  loading: boolean;
  error: string;
  /** True only when a fresh authoritative Command Center snapshot was read. */
  refresh: () => Promise<boolean>;
  source: DataSource;
  setSource: (source: DataSource) => void;
  setControls: (patch: ControlPatch, reason: string) => Promise<{ ok: boolean; error?: string }>;
  explain: () => Promise<ExplainResponse>;
  auditTail: (limit: number) => Promise<{ ok: boolean; items: unknown[] }>;
};

const CommandCenterContext = createContext<CommandCenterValue | null>(null);

function confirmMutation(title: string, message: string): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    Alert.alert(
      title,
      message,
      [
        { text: "Cancel", style: "cancel", onPress: () => finish(false) },
        { text: "Confirm", style: "destructive", onPress: () => finish(true) },
      ],
      { cancelable: true, onDismiss: () => finish(false) },
    );
  });
}

function useCommandCenterController(): CommandCenterValue {
  const { state, session } = useStore();
  const [source, setSource] = useState<DataSource>(state.ccDataSource ?? "backend");
  const [snapshot, setSnapshot] = useState<CommandCenterSnapshot | null>(null);
  const [reconciliation, setReconciliation] = useState<ReconciliationState<CommandCenterSnapshot>>(
    () => new Reconciler<CommandCenterSnapshot>().snapshot(),
  );
  const [canonicalSnapshot, setCanonicalSnapshot] = useState<CanonicalSystemSnapshot | null>(null);
  const [canonicalReconciliation, setCanonicalReconciliation] = useState<ReconciliationState<CanonicalSystemSnapshot>>(
    () => new Reconciler<CanonicalSystemSnapshot>().snapshot(),
  );
  const [canonicalLoading, setCanonicalLoading] = useState<boolean>(true);
  const [canonicalError, setCanonicalError] = useState<string>("");
  const [realtimeSummary, setRealtimeSummary] = useState<ReconciliationState<SummaryData>>(
    () => new Reconciler<SummaryData>().snapshot(),
  );
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>("");
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const reconcilerRef = useRef<Reconciler<CommandCenterSnapshot> | null>(null);
  const canonicalReconcilerRef = useRef<Reconciler<CanonicalSystemSnapshot> | null>(null);
  const refreshInFlightRef = useRef(false);
  const realtimeReconcilerRef = useRef<Reconciler<SummaryData> | null>(null);
  const summaryWsRef = useRef<VictorSummaryWS | null>(null);

  const provider = useMemo(() => {
    if (source === "backend") return createBackendCommandCenterProvider(state.baseUrl, state.role === "operator" ? state.adminKey : undefined);
    return createMockCommandCenterProvider();
  }, [source, state.baseUrl, state.adminKey, state.role]);

  function getReconciler(): Reconciler<CommandCenterSnapshot> {
    if (!reconcilerRef.current) reconcilerRef.current = new Reconciler<CommandCenterSnapshot>();
    return reconcilerRef.current;
  }

  function getCanonicalReconciler(): Reconciler<CanonicalSystemSnapshot> {
    if (!canonicalReconcilerRef.current) canonicalReconcilerRef.current = new Reconciler<CanonicalSystemSnapshot>();
    return canonicalReconcilerRef.current;
  }

  async function refresh(): Promise<boolean> {
    if (refreshInFlightRef.current) return false;
    refreshInFlightRef.current = true;
    let commandCenterRefreshSucceeded = false;
    setLoading(true);
    setCanonicalLoading(true);

    const reconciler = getReconciler();
    const canonicalReconciler = getCanonicalReconciler();
    try {
      try {
        const snap = await provider.snapshot();
        commandCenterRefreshSucceeded = reconciler.acceptAuthoritative(
          snap,
          snap.portfolio.updatedAtMs,
          Date.now(),
        );
        const next = reconciler.snapshot();
        setSnapshot(next.value ?? null);
        setReconciliation(next);
        setError("");
      } catch (error: unknown) {
        reconciler.recordError(error);
        const next = reconciler.snapshot();
        setReconciliation(next);
        setSnapshot(next.value ?? null);
        setError(error instanceof Error ? error.message : String(error));
      }

      // The canonical domain projection is produced by this same provider
      // refresh. Its fund summary input is reused from the Command Center read,
      // avoiding a second /api/fund/summary request.
      try {
        const canonical = await provider.canonicalSnapshot();
        const observedTsMs = canonical.observedTsMs || canonical.health.observedTsMs;
        canonicalReconciler.acceptAuthoritative(canonical, observedTsMs, Date.now());
        const next = canonicalReconciler.snapshot();
        setCanonicalSnapshot(next.value ?? null);
        setCanonicalReconciliation(next);
        setCanonicalError("");
      } catch (error: unknown) {
        canonicalReconciler.recordError(error);
        const next = canonicalReconciler.snapshot();
        setCanonicalReconciliation(next);
        setCanonicalSnapshot(next.value ?? null);
        setCanonicalError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      setLoading(false);
      setCanonicalLoading(false);
      refreshInFlightRef.current = false;
    }
    return commandCenterRefreshSucceeded;
  }

  useEffect(() => {
    // A source/base-url change starts a new reconciliation epoch; observations
    // from the previous provider must not become truth for the new provider.
    reconcilerRef.current = new Reconciler<CommandCenterSnapshot>();
    canonicalReconcilerRef.current = new Reconciler<CanonicalSystemSnapshot>();
    setReconciliation(reconcilerRef.current.snapshot());
    setSnapshot(null);
    setCanonicalReconciliation(canonicalReconcilerRef.current.snapshot());
    setCanonicalSnapshot(null);
    setCanonicalError("");
    void refresh();
    if (timer.current) clearInterval(timer.current);
    const ms = Number(state.ccRefreshMs ?? 4500);
    timer.current = setInterval(() => void refresh(), Math.max(1500, ms));
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider]);

  useEffect(() => {
    // Realtime is advisory transport only. The websocket never writes the
    // canonical CommandCenterSnapshot and never participates in mutations.
    realtimeReconcilerRef.current = new Reconciler<SummaryData>();
    setRealtimeSummary(realtimeReconcilerRef.current.snapshot());

    if (source !== "backend") {
      summaryWsRef.current?.disconnect();
      summaryWsRef.current = null;
      return;
    }

    const ws = new VictorSummaryWS();
    summaryWsRef.current = ws;
    const reconciler = realtimeReconcilerRef.current;
    const removeObservation = ws.onObservation((message, receivedAtMs) => {
      reconciler.acceptRealtime(message.data, receivedAtMs, receivedAtMs);
      setRealtimeSummary(reconciler.snapshot());
    });
    const removeError = ws.onError((message) => {
      reconciler.recordError(message);
      setRealtimeSummary(reconciler.snapshot());
    });

    // Request complete summaries. Delta mode would require a client-side merge
    // buffer, which would create a second state arbiter; reconciliation owns the
    // only realtime state instead.
    ws.connect(state.baseUrl, { mode: "summary" });

    return () => {
      removeObservation();
      removeError();
      ws.disconnect();
      if (summaryWsRef.current === ws) summaryWsRef.current = null;
    };
  }, [source, state.baseUrl]);

  async function setControls(patch: ControlPatch, reason: string) {
    const context = {
      role: state.role === "operator" ? "operator" as const : "read_only" as const,
      locked: Boolean(session.locked),
      adminKeyPresent: Boolean(state.adminKey?.trim()),
      backendReachable: source === "backend" && snapshot !== null && !error,
      // Live authority remains closed until the explicit Issue #89 activation review.
      backendLiveAuthority: false,
      explicitConfirmation: false,
    };
    const kind = mutationKindForSettingsPatch(patch as Record<string, unknown>);
    const preflight = guardMutation(kind, context);
    if (!preflight.allowed && preflight.reasonCode !== "explicit_confirmation_required") {
      return { ok: false, error: `mutation_denied:${preflight.reasonCode}` };
    }

    const confirmed = await confirmMutation(
      "Confirm operator change",
      `${reason}\n\nThis changes backend operator state. Confirm only if this action is intentional.`,
    );
    if (!confirmed) return { ok: false, error: "mutation_cancelled" };

    const allowed = guardMutation(kind, { ...context, explicitConfirmation: true });
    if (!allowed.allowed) return { ok: false, error: `mutation_denied:${allowed.reasonCode}` };
    return await provider.setControls(patch, reason);
  }

  async function explain(): Promise<ExplainResponse> {
    return await provider.explain();
  }

  async function auditTail(limit: number) {
    return await provider.auditTail(limit);
  }

  const canonicalFreshness = canonicalSnapshot
    ? combineDataFreshness(canonicalSnapshot.freshness, canonicalReconciliation.freshness)
    : canonicalReconciliation.freshness;

  return {
    snapshot,
    reconciliation,
    canonicalSnapshot,
    canonicalReconciliation,
    canonicalFreshness,
    canonicalLoading,
    canonicalError,
    realtimeSummary,
    loading,
    error,
    refresh,
    source,
    setSource,
    setControls,
    explain,
    auditTail,
  };
}

export function CommandCenterProvider({ children }: { children: React.ReactNode }) {
  const value = useCommandCenterController();
  return React.createElement(CommandCenterContext.Provider, { value }, children);
}

export function useCommandCenter() {
  const value = useContext(CommandCenterContext);
  if (!value) throw new Error("CommandCenterProvider missing");
  return value;
}
