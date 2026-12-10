import React, { useCallback, useMemo, useRef, useState } from "react";
import { View, Text, ScrollView, Pressable } from "react-native";
import { useFocusEffect } from '@react-navigation/native';
import { useTheme } from "../../utils/useTheme";
import { pageContentContainerStyle, pageShellStyle } from '../../utils/layout';
import { SurfaceCard } from "../../components/v2/SurfaceCard";
import { TopStatusBar } from "../../components/cc/TopStatusBar";
import { SectionHeading, StatusBadge } from "../../components/v2/OperatorPrimitives";
import { ConfirmReasonDialog } from "../../components/cc/ConfirmReasonDialog";
import { ConfirmDialog } from "../../components/v2/ConfirmDialog";
import { useCommandCenter } from "../../commandCenter/useCommandCenter";
import { formatExplainResponse } from "../../commandCenter/executionSummary";
import type { ControlPatch } from "../../commandCenter/types";
import { useStore } from "../../state/store";
import { exportRftEpisodes } from "../../api/client";
import { getRftEpisodeSample, getRftReplayBundle, verifyRftReplayBundle, type RftEpisode, type RftReplayBundle, type RftReplayVerification } from "../../api/rft";
import { sanitizeDiagnosticText } from "../../api/diagnosticSanitizer";

type PendingToggle = { title: string; body: string; patch: ControlPatch; tone?: "neutral" | "danger" };

export function GovernanceRulesScreen() {
  const theme = useTheme();
  const cc = useCommandCenter();
  const { state, set } = useStore();
  const snap = cc.snapshot;
  const [pending, setPending] = useState<PendingToggle | null>(null);
  const [explain, setExplain] = useState<string>("");
  const [status, setStatus] = useState<string>("");
  const [exportOpen, setExportOpen] = useState<boolean>(false);
  const [rftEpisodes, setRftEpisodes] = useState<RftEpisode[]>([]);
  const [rftSampleOrigin, setRftSampleOrigin] = useState<string | null>(null);
  const [rftLoading, setRftLoading] = useState(false);
  const [rftError, setRftError] = useState<string | null>(null);
  const [selectedReplayEventId, setSelectedReplayEventId] = useState<string | null>(null);
  const [replayBundle, setReplayBundle] = useState<RftReplayBundle | null>(null);
  const [replayOrigin, setReplayOrigin] = useState<string | null>(null);
  const [replayLoading, setReplayLoading] = useState(false);
  const [replayError, setReplayError] = useState<string | null>(null);
  const [verification, setVerification] = useState<RftReplayVerification | null>(null);
  const [verificationLoading, setVerificationLoading] = useState(false);
  const [verificationError, setVerificationError] = useState<string | null>(null);
  const rftSampleRequest = useRef(0);
  const rftReplayRequest = useRef(0);

  const rules = snap?.governance;
  const visibleRftEpisodes = rftSampleOrigin === state.baseUrl && cc.source === 'backend' ? rftEpisodes : [];
  const visibleReplayBundle = replayOrigin === state.baseUrl && cc.source === 'backend' ? replayBundle : null;
  const visibleVerification = visibleReplayBundle ? verification : null;
  const dsLabel = cc.source === "backend" ? "Backend" : "Demo";
  const canExport = cc.source === "backend" && state.role === "operator" && Boolean(state.adminKey);

  const refreshRftSample = useCallback(async () => {
    const token = ++rftSampleRequest.current;
    rftReplayRequest.current += 1;
    if (cc.source !== "backend" || !state.baseUrl) {
      setRftLoading(false);
      setRftError(cc.source !== "backend" ? "backend_source_required" : "backend_url_not_configured");
      return;
    }
    setRftLoading(true);
    setRftError(null);
    setSelectedReplayEventId(null);
    setReplayBundle(null);
    setReplayOrigin(null);
    setReplayError(null);
    setVerification(null);
    setVerificationError(null);
    try {
      const episodes = await getRftEpisodeSample(state.baseUrl, 5, state.adminKey || undefined);
      if (token === rftSampleRequest.current) {
        setRftEpisodes(episodes);
        setRftSampleOrigin(state.baseUrl);
      }
    } catch (error) {
      if (token === rftSampleRequest.current) {
        setRftError(error instanceof Error ? (sanitizeDiagnosticText(error.message) ?? "rft_episode_sample_unavailable").slice(0, 120) : "rft_episode_sample_unavailable");
      }
    } finally {
      if (token === rftSampleRequest.current) setRftLoading(false);
    }
  }, [cc.source, state.baseUrl, state.adminKey]);

  useFocusEffect(
    useCallback(() => {
      void refreshRftSample();
      return () => { rftSampleRequest.current += 1; rftReplayRequest.current += 1; };
    }, [refreshRftSample]),
  );

  async function inspectReplay(eventId: string) {
    const identity = String(eventId ?? "").trim();
    if (!identity || cc.source !== "backend" || !state.baseUrl) {
      setReplayError("rft_replay_event_unavailable");
      return;
    }
    const token = ++rftReplayRequest.current;
    setSelectedReplayEventId(identity);
    setReplayLoading(true);
    setReplayError(null);
    setReplayBundle(null);
    setVerification(null);
    setVerificationError(null);
    try {
      const bundle = await getRftReplayBundle(state.baseUrl, identity, state.adminKey || undefined);
      if (token === rftReplayRequest.current) {
        setReplayBundle(bundle);
        setReplayOrigin(state.baseUrl);
      }
    } catch (error) {
      if (token === rftReplayRequest.current) {
        setReplayError(error instanceof Error ? (sanitizeDiagnosticText(error.message) ?? "rft_replay_bundle_unavailable").slice(0, 120) : "rft_replay_bundle_unavailable");
      }
    } finally {
      if (token === rftReplayRequest.current) setReplayLoading(false);
    }
  }

  async function verifySelectedReplay() {
    if (!visibleReplayBundle || !state.baseUrl || cc.source !== "backend") {
      setVerificationError("rft_replay_bundle_unavailable");
      return;
    }
    const token = ++rftReplayRequest.current;
    setVerificationLoading(true);
    setVerificationError(null);
    setVerification(null);
    try {
      const result = await verifyRftReplayBundle(state.baseUrl, visibleReplayBundle, state.adminKey || undefined);
      if (token === rftReplayRequest.current) setVerification(result);
    } catch (error) {
      if (token === rftReplayRequest.current) {
        setVerificationError(error instanceof Error ? (sanitizeDiagnosticText(error.message) ?? "rft_replay_verification_unavailable").slice(0, 120) : "rft_replay_verification_unavailable");
      }
    } finally {
      if (token === rftReplayRequest.current) setVerificationLoading(false);
    }
  }

  async function applyToggle(patch: ControlPatch, reason: string) {
    setStatus("Applying…");
    try {
      const r = await cc.setControls(patch, reason);
      if (!r.ok) setStatus(r.error ? `Failed · ${r.error}` : "Failed");
      else {
        const refreshed = await cc.refresh();
        setStatus(refreshed
          ? "Applied · backend state refreshed."
          : "Command accepted · backend refresh not yet confirmed.");
      }
    } catch (e: unknown) {
      setStatus(e instanceof Error ? e.message : String(e));
    } finally {
      setPending(null);
    }
  }

  async function runExplain() {
    setStatus("Explaining…");
    try {
      const r = await cc.explain();
      setExplain(formatExplainResponse(r));
      setStatus("");
    } catch (e: unknown) {
      setStatus(e instanceof Error ? e.message : String(e));
    }
  }

  async function doExportEpisodes(reason: string) {
    setExportOpen(false);
    if (!canExport) {
      setStatus("Unlock operator mode and connect to backend before exporting.");
      return;
    }
    setStatus("Exporting RFT episodes…");
    try {
      const res = await exportRftEpisodes(
        state.baseUrl,
        { reason, limit: 500 },
        state.adminKey
      );
      const ok = Boolean((res as Record<string, unknown>)?.ok);
      if (!ok) {
        setStatus(`Export failed · ${String((res as Record<string, unknown>)?.error ?? "unknown")}`);
        return;
      }
      setStatus(`Episodes exported · ${String((res as Record<string, unknown>)?.count ?? 0)} records`);
    } catch (e: unknown) {
      setStatus(e instanceof Error ? e.message : String(e));
    }
  }

  const toggles = useMemo<PendingToggle[]>(() => {
    if (!rules) return [] as PendingToggle[];
    const nextCycle = <T extends string>(cur: T | undefined, vals: T[]): T => {
      const i = Math.max(0, vals.indexOf((cur ?? "") as T));
      return vals[(i + 1) % vals.length];
    };
    const sendNext = nextCycle(rules.forceSendMode as any, ["", "protected_rpc", "private", "public"] as any);
    const gasNext = nextCycle(rules.forceGasMode as any, ["", "standard", "fast", "instant"] as any);
    const brainNext = nextCycle(rules.brainMode as any, ["", "off", "baseline", "rl"] as any);
    const aggressionNext = nextCycle((rules.aggressionMode ?? "balanced") as any, ["conservative", "balanced", "aggressive"] as any);
    return [
      {
        title: rules.paused
          ? (rules.controlMode === "auto" ? "Request Auto Resume" : "Resume Assist")
          : "Pause AI",
        body: rules.paused
          ? (rules.controlMode === "auto"
            ? "Requests Auto mode; backend live authority and admission gates must permit it."
            : "Resumes scanning and operator-assisted review. Autonomous execution remains off.")
          : "Stops autonomous execution and applies the operator pause.",
        patch: rules.paused
          ? { controlMode: rules.controlMode === "auto" ? "auto" : "assist" }
          : { paused: true },
        tone: rules.paused ? "neutral" : "danger",
      },
      {
        title: rules.sandboxOnly ? "Disable Sandbox-Only" : "Enable Sandbox-Only",
        body: "Sandbox-only keeps execution constrained; live capital stays protected.",
        patch: { sandboxOnly: !rules.sandboxOnly },
      },
      {
        title: rules.allocationsFrozen ? "Unfreeze allocations" : "Freeze allocations",
        body: "When frozen, auto-trading still functions, but the capital layer cannot move capital between strategies.",
        patch: { allocationsFrozen: !rules.allocationsFrozen },
      },
      {
        title: rules.evolutionFrozen ? "Unfreeze evolution" : "Freeze evolution",
        body: "Freeze evolution prevents strategy mutation/meta evolution. Recommended for v1 stability.",
        patch: { evolutionFrozen: !rules.evolutionFrozen },
      },
      {
        title: rules.mutationEnabled ? "Disable mutation" : "Enable mutation",
        body: "Mutation should remain OFF until alpha is statistically proven.",
        patch: { mutationEnabled: !rules.mutationEnabled },
      },
      {
        title: rules.governanceEnabled ? "Disable governance engine" : "Enable governance engine",
        body: "Governance adds additional constraints and approvals; disable only for debugging with extreme care.",
        patch: { governanceEnabled: !rules.governanceEnabled },
        tone: rules.governanceEnabled ? "danger" : "neutral",
      },
      {
        title: (rules.fullSystemEnabled ?? false) ? "Disable full system" : "Enable full system",
        body: "Full system enables coordinated evolution, governance, reward traces, and mutation staging with safe defaults.",
        patch: { fullSystemEnabled: !(rules.fullSystemEnabled ?? false) },
      },
      {
        title: (rules.metricsEnabled ?? true) ? "Disable metrics" : "Enable metrics",
        body: "Metrics are observability-only. Disabling reduces overhead slightly (recommended only on ultra-low-latency nodes).",
        patch: { metricsEnabled: !(rules.metricsEnabled ?? true) },
      },
      {
        title: (rules.latencyProfilingEnabled ?? true) ? "Disable latency profiling" : "Enable latency profiling",
        body: "Collects p50/p90/p99 loop + execution latency. Observability only; never used for decisions.",
        patch: { latencyProfilingEnabled: !(rules.latencyProfilingEnabled ?? true) },
      },
      {
        title: (rules.rewardTraceEnabled ?? true) ? "Disable reward trace" : "Enable reward trace",
        body: "Logs reward components per decision/trade outcome. Recommended ON for replay verification and grader analysis.",
        patch: { rewardTraceEnabled: !(rules.rewardTraceEnabled ?? true) },
      },
      {
        title: (rules.rftEpisodeExportEnabled ?? false) ? "Disable RFT episode export" : "Enable RFT episode export",
        body: "Admin-gated deterministic episode export for proposal-only reinforcement fine-tuning workflows.",
        patch: { rftEpisodeExportEnabled: !(rules.rftEpisodeExportEnabled ?? false) },
      },
      {
        title: (rules.chaosBreakersEnabled ?? true) ? "Disable anomaly breakers" : "Enable anomaly breakers",
        body: "Gas spikes and RPC error storms can force Defensive Mode. Disabling is not recommended.",
        patch: { chaosBreakersEnabled: !(rules.chaosBreakersEnabled ?? true) },
        tone: (rules.chaosBreakersEnabled ?? true) ? "neutral" : "danger",
      },
      {
        title: (rules.rpcBatchEnabled ?? false) ? "Disable RPC batching" : "Enable RPC batching",
        body: "Batching reduces latency on supportive providers. If your RPC rejects batched JSON, keep OFF.",
        patch: { rpcBatchEnabled: !(rules.rpcBatchEnabled ?? false) },
      },
      {
        title: (rules.kellyEnabled ?? false) ? "Disable Kelly sizing" : "Enable Kelly sizing",
        body: "Kelly sizing increases capital efficiency after sufficient history. Default OFF until explicitly enabled.",
        patch: { kellyEnabled: !(rules.kellyEnabled ?? false) },
      },
      {
        title: (rules.autoReinvestEnabled ?? false) ? "Disable auto-reinvest" : "Enable auto-reinvest",
        body: "Adds the configured percentage of net, canonically settled profit only when the receipt input token matches the configured unit token. The backend blocks reinvestment until the asset basis and positive net-profit conditions are satisfied.",
        patch: { autoReinvestEnabled: !(rules.autoReinvestEnabled ?? false) },
      },
      {
        title: `Cycle aggression mode → ${aggressionNext}`,
        body: "Deterministic treasury/aggression posture. Conservative reduces size pressure; aggressive raises urgency and size caps within governance bounds.",
        patch: { aggressionMode: aggressionNext as any },
      },
      {
        title: `Cycle send mode override → ${sendNext || "(none)"}`,
        body: "Forces send mode at execution time. Operator override wins over planners. Leave NONE for normal behavior.",
        patch: { forceSendMode: sendNext as any },
        tone: sendNext === "public" ? "danger" : "neutral",
      },
      {
        title: `Cycle gas mode override → ${gasNext || "(none)"}`,
        body: "Forces gas preset mode at execution time. Leave NONE for default strategy behavior.",
        patch: { forceGasMode: gasNext as any },
      },
      {
        title: `Cycle brain mode → ${brainNext || "(none)"}`,
        body: "Controls learning/exploration posture. RL is recommended only after alpha is proven + probation staging enabled.",
        patch: { brainMode: brainNext as any },
      },
    ];
  }, [rules]);

  return (
    <ScrollView style={pageShellStyle(theme)} contentContainerStyle={pageContentContainerStyle(theme, 40)}>
      <TopStatusBar title="Rules" subtitle="Permissions · replay export · immutable change history" rightTag={`Data: ${dsLabel}`} live={cc.source === "backend"} />

      <View style={{ height: theme.spacing.md }} />
      <SurfaceCard glow="cyan">
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Rulebook (v1)</Text>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Pressable
              onPress={() => {
                const next = cc.source === "backend" ? "mock" : "backend";
                cc.setSource(next);
                set({ ccDataSource: next });
              }}
              style={{ paddingVertical: 6, paddingHorizontal: 10, borderRadius: theme.radii.pill, backgroundColor: theme.colors.surface2 }}
            >
              <Text style={{ color: theme.colors.textMuted, fontWeight: "900" }}>Switch Source</Text>
            </Pressable>
            <Pressable onPress={() => void cc.refresh()} style={{ paddingVertical: 6, paddingHorizontal: 10, borderRadius: theme.radii.pill, backgroundColor: theme.colors.surface2 }}>
              <Text style={{ color: theme.colors.textMuted, fontWeight: "900" }}>Refresh</Text>
            </Pressable>
          </View>
        </View>

        {rules ? (
          <View style={{ marginTop: theme.spacing.md }}>
            <Text style={{ color: theme.colors.textFaint, ...theme.typography.mono }}>Focus: {rules.v1Focus}</Text>
            <Text style={{ color: theme.colors.textFaint, marginTop: 6, ...theme.typography.mono }}>AI authority: {rules.aiAuthority}</Text>
            <Text style={{ color: theme.colors.textFaint, marginTop: 6, ...theme.typography.mono }}>Paused: {rules.paused ? "yes" : "no"} · Sandbox-only: {rules.sandboxOnly ? "yes" : "no"}</Text>
            <Text style={{ color: theme.colors.textFaint, marginTop: 6, ...theme.typography.mono }}>
              Metrics: {(rules.metricsEnabled ?? true) ? "on" : "off"} · Latency: {(rules.latencyProfilingEnabled ?? true) ? "on" : "off"} · Reward trace: {(rules.rewardTraceEnabled ?? true) ? "on" : "off"}
            </Text>
            <Text style={{ color: theme.colors.textFaint, marginTop: 6, ...theme.typography.mono }}>
              RFT export: {(rules.rftEpisodeExportEnabled ?? false) ? "on" : "off"} · Aggression: {rules.aggressionMode || "balanced"} · Full system: {(rules.fullSystemEnabled ?? false) ? "on" : "off"} · Send override: {rules.forceSendMode || "(none)"} · Gas override: {rules.forceGasMode || "(none)"} · Brain: {rules.brainMode || "(default)"}
            </Text>
          </View>
        ) : (
          <Text style={{ color: theme.colors.textMuted, marginTop: theme.spacing.md }}>Loading rules…</Text>
        )}
      </SurfaceCard>

      <View style={{ height: theme.spacing.md }} />
      <SurfaceCard glow="violet">
        <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Controls</Text>
        <Text style={{ color: theme.colors.textMuted, marginTop: 6, ...theme.typography.body }}>
          Every change requires a reason and is appended to an immutable log.
        </Text>

        <View style={{ marginTop: theme.spacing.md, gap: 10 }}>
          {toggles.map((t) => (
            <Pressable
              key={t.title}
              onPress={() => setPending(t)}
              style={{ paddingVertical: 14, paddingHorizontal: 12, borderRadius: theme.radii.lg, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}
            >
              <Text style={{ color: t.tone === "danger" ? theme.colors.danger : theme.colors.text, fontWeight: "900" }}>{t.title}</Text>
              <Text style={{ color: theme.colors.textMuted, marginTop: 4, ...theme.typography.body }}>{t.body}</Text>
            </Pressable>
          ))}
        </View>

        <Pressable
          onPress={() => setExportOpen(true)}
          disabled={!canExport}
          style={{
            marginTop: theme.spacing.lg,
            paddingVertical: 12,
            borderRadius: theme.radii.md,
            backgroundColor: canExport ? theme.colors.cyan : theme.colors.border,
            alignItems: "center",
          }}
        >
          <Text style={{ color: theme.colors.bg0, fontWeight: "900" }}>Export RFT Episodes</Text>
        </Pressable>
        <Text style={{ color: theme.colors.textFaint, marginTop: 8, ...theme.typography.body }}>
          {canExport ? "Creates deterministic replay-driven training episodes without changing execution semantics." : "Connect to backend and unlock operator session to export."}
        </Text>

        <Pressable
          onPress={() => void runExplain()}
          style={{ marginTop: theme.spacing.md, paddingVertical: 12, borderRadius: theme.radii.md, backgroundColor: theme.colors.surface2, alignItems: "center" }}
        >
          <Text style={{ color: theme.colors.text, fontWeight: "900" }}>Explain My Capital</Text>
        </Pressable>

        {status ? <Text style={{ color: theme.colors.textFaint, marginTop: theme.spacing.md }}>{status}</Text> : null}
      </SurfaceCard>

      <View style={{ height: theme.spacing.md }} />
      <SurfaceCard glow="none">
        <SectionHeading title="RFT replay inspector" detail="READ-ONLY · DETERMINISTIC EVIDENCE" />
        <View style={{ marginTop: 8, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <StatusBadge
            tone={cc.source !== "backend" ? "unavailable" : rftLoading ? "pending" : rftError ? "unavailable" : visibleRftEpisodes.length ? "confirmed" : "neutral"}
            label={cc.source !== "backend" ? "BACKEND REQUIRED" : rftLoading ? "LOADING SAMPLE" : rftError ? "SAMPLE UNAVAILABLE" : visibleRftEpisodes.length ? "SAMPLE READY" : "NO EPISODES"}
          />
          <Pressable onPress={() => void refreshRftSample()} disabled={rftLoading} accessibilityRole="button">
            <Text style={{ color: theme.colors.cyan, fontWeight: '900' }}>{rftLoading ? 'Loading…' : 'Refresh sample'}</Text>
          </Pressable>
        </View>
        {rftError ? <Text style={{ color: theme.colors.warn, marginTop: 8 }}>Sample unavailable · {rftError}</Text> : null}
        {visibleRftEpisodes.length === 0 && !rftLoading && !rftError ? (
          <Text style={{ color: theme.colors.textMuted, marginTop: 8 }}>No deterministic replay episodes were returned by the backend.</Text>
        ) : null}
        {visibleRftEpisodes.map((episode) => {
          const context = episode.context;
          const eventId = context.replay_event_id;
          return (
            <View key={context.episode_id} style={{ marginTop: 10, padding: 10, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
              <Text style={{ color: theme.colors.text, fontWeight: '900' }}>Episode {context.episode_id}</Text>
              <Text style={{ color: theme.colors.textFaint, marginTop: 4, ...theme.typography.mono }}>Decision: {context.decision_id}</Text>
              <Text style={{ color: theme.colors.textFaint, marginTop: 4 }}>Opportunity: {context.opportunity_id} · Route: {context.route_id || '—'}</Text>
              <Text style={{ color: theme.colors.textFaint, marginTop: 4 }}>{context.chain} · chain ID {context.chain_id > 0 ? context.chain_id : '—'} · block {context.block_number > 0 ? context.block_number : '—'} · reference {typeof episode.reference.quality === 'string' ? episode.reference.quality : '—'}</Text>
              <Text style={{ color: theme.colors.textFaint, marginTop: 4, ...theme.typography.mono }}>Replay event: {eventId || 'NOT AVAILABLE'}</Text>
              <Pressable
                onPress={() => eventId ? void inspectReplay(eventId) : undefined}
                disabled={!eventId || replayLoading}
                accessibilityRole="button"
                style={{ marginTop: 8, paddingVertical: 9, borderRadius: theme.radii.md, backgroundColor: eventId ? theme.colors.surface2 : theme.colors.border, alignItems: 'center' }}
              >
                <Text style={{ color: theme.colors.text, fontWeight: '800' }}>{selectedReplayEventId === eventId && replayLoading ? 'Loading bundle…' : 'Inspect replay bundle'}</Text>
              </Pressable>
            </View>
          );
        })}
        {replayError ? <Text style={{ color: theme.colors.warn, marginTop: 8 }}>Replay bundle unavailable · {replayError}</Text> : null}
        {visibleReplayBundle ? (
          <View style={{ marginTop: 12, padding: 12, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.cyan, backgroundColor: theme.colors.surface1 }}>
            <Text style={{ color: theme.colors.text, fontWeight: '900' }}>Replay bundle · {visibleReplayBundle.event_id}</Text>
            <Text style={{ color: theme.colors.textFaint, marginTop: 5, ...theme.typography.mono }}>Decision: {visibleReplayBundle.decision_id}</Text>
            <Text style={{ color: theme.colors.textFaint, marginTop: 5 }}>{visibleReplayBundle.chain} · chain ID {visibleReplayBundle.chain_id > 0 ? visibleReplayBundle.chain_id : '—'} · block {visibleReplayBundle.block_number > 0 ? visibleReplayBundle.block_number : '—'}</Text>
            <Text style={{ color: theme.colors.textFaint, marginTop: 5, ...theme.typography.mono }}>Stored event hash: {visibleReplayBundle.event_hash || '—'}</Text>
            <Pressable onPress={() => void verifySelectedReplay()} disabled={verificationLoading} accessibilityRole="button" style={{ marginTop: 10, paddingVertical: 10, borderRadius: theme.radii.md, backgroundColor: theme.colors.cyan, alignItems: 'center' }}>
              <Text style={{ color: theme.colors.bg0, fontWeight: '900' }}>{verificationLoading ? 'Verifying…' : 'Verify replay integrity'}</Text>
            </Pressable>
          </View>
        ) : null}
        {verificationError ? <Text style={{ color: theme.colors.warn, marginTop: 8 }}>Verification unavailable · {verificationError}</Text> : null}
        {visibleVerification ? (
          <View style={{ marginTop: 10, padding: 10, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.border }}>
            <StatusBadge tone={visibleVerification.ok ? "confirmed" : "degraded"} label={visibleVerification.ok ? "REPLAY INTEGRITY VERIFIED" : "REPLAY INTEGRITY MISMATCH"} />
            <Text style={{ color: theme.colors.textFaint, marginTop: 8, ...theme.typography.mono }}>Event ID: {visibleVerification.event_id}</Text>
            <Text style={{ color: theme.colors.textFaint, marginTop: 5, ...theme.typography.mono }}>Decision ID: {visibleVerification.decision_id}</Text>
            <Text style={{ color: theme.colors.textFaint, marginTop: 5, ...theme.typography.mono }}>Computed event ID: {visibleVerification.computed_event_id}</Text>
            <Text style={{ color: theme.colors.textFaint, marginTop: 5, ...theme.typography.mono }}>Computed decision ID: {visibleVerification.computed_decision_id}</Text>
            <Text style={{ color: theme.colors.textFaint, marginTop: 5, ...theme.typography.mono }}>Stored hash: {visibleVerification.stored_hash}</Text>
            <Text style={{ color: theme.colors.textFaint, marginTop: 5, ...theme.typography.mono }}>Computed hash: {visibleVerification.computed_hash}</Text>
          </View>
        ) : null}
        <Text style={{ color: theme.colors.textFaint, marginTop: 10 }}>Replay evidence is read-only. Verification does not execute, admit, size, promote, settle, or authorize any strategy.</Text>
      </SurfaceCard>

      <View style={{ height: theme.spacing.md }} />
      <SurfaceCard glow="none">
        <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Change History</Text>
        <Text style={{ color: theme.colors.textMuted, marginTop: 6, ...theme.typography.body }}>
          Immutable log (hash chained). Export via backend audit endpoint.
        </Text>
        <View style={{ marginTop: theme.spacing.md }}>
          {(snap?.governanceHistory ?? []).slice(0, 10).map((e) => (
            <View key={e.id} style={{ paddingVertical: 12, borderTopWidth: 1, borderTopColor: theme.colors.border }}>
              <Text style={{ color: theme.colors.text, fontWeight: "900" }}>{e.action}</Text>
              <Text style={{ color: theme.colors.textMuted, marginTop: 4, ...theme.typography.body }}>Actor: {e.actor} · Reason: {e.reason}</Text>
              <Text style={{ color: theme.colors.textFaint, marginTop: 6, ...theme.typography.mono }}>Hash: {e.hash} · Prev: {e.prevHash}</Text>
            </View>
          ))}
        </View>
      </SurfaceCard>

      <ConfirmReasonDialog
        visible={!!pending}
        title={pending?.title ?? "Confirm"}
        body={pending?.body ?? ""}
        tone={pending?.tone ?? "neutral"}
        requireReason
        onCancel={() => setPending(null)}
        onConfirm={(reason) => pending && applyToggle(pending.patch, reason)}
      />

      <ConfirmReasonDialog
        visible={exportOpen}
        title="Export RFT Episodes"
        body="Exports deterministic replay-backed proposal-only training episodes. Provide a reason for the audit log."
        tone="neutral"
        requireReason
        onCancel={() => setExportOpen(false)}
        onConfirm={(reason) => void doExportEpisodes(reason)}
      />

      <ConfirmDialog
        visible={!!explain}
        title="Explain My Capital"
        body={explain}
        confirmText="Close"
        cancelText="Close"
        onCancel={() => setExplain("")}
        onConfirm={() => setExplain("")}
      />
    </ScrollView>
  );
}
