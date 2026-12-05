import React from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { SurfaceCard } from "../components/v2/SurfaceCard";
import { TopStatusBar } from "../components/cc/TopStatusBar";
import { useCommandCenter } from "../commandCenter/useCommandCenter";
import { pageContentContainerStyle, pageShellStyle } from "../utils/layout";
import { useTheme } from "../utils/useTheme";

function display(value: unknown, fallback = "Unavailable"): string {
  if (typeof value === "string" && value.trim()) return value;
  if (typeof value === "number" && Number.isFinite(value)) return value.toFixed(3);
  if (typeof value === "boolean") return value ? "YES" : "NO";
  return fallback;
}
function shortHash(hash?: string): string {
  if (!hash) return "hash unavailable";
  return hash.slice(0, 10) + "…" + hash.slice(-8);
}

function isMevFamily(family?: string): boolean {
  return /mev/i.test(family ?? "");
}
function blockspaceStatus(blockspace: any): string {
  if (!blockspace || blockspace.ok !== true) {
    return "DATA UNAVAILABLE · " + display(blockspace?.reasonCode, "blockspace_state_unavailable");
  }
  return display(blockspace.status, "STATUS UNKNOWN");
}

function formatObservedAt(timestamp?: number): string {
  if (typeof timestamp !== "number") return "Unavailable";
  if (!Number.isFinite(timestamp)) return "Unavailable";
  if (timestamp === 0) return "Unavailable";
  return new Date(timestamp).toLocaleString();
}

function selectMevData(snapshot: any) {
  const mev = snapshot?.mev;
  return {
    mev,
    blockspace: snapshot?.blockspace,
    opportunities: (snapshot?.opportunities ?? []).filter((item: any) => isMevFamily(item.strategyFamily ?? item.family)),
    activity: (snapshot?.activity?.transactions ?? []).filter((item: any) => isMevFamily(item.family)),
    pendingSamples: mev?.samplePending ?? [],
  };
}

function Metric({ label, value }: { label: string; value: string }) {
  const theme = useTheme();
  return <View style={{ flex: 1, minWidth: 120 }}><Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>{label}</Text><Text style={{ color: theme.colors.text, marginTop: 4, fontWeight: "900" }}>{value}</Text></View>;
}

function MevMonitor({ mev }: { mev: any }) {
  const theme = useTheme();
  return <SurfaceCard glow="violet">
    <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>MEV monitor</Text>
    <Text style={{ color: theme.colors.textMuted, marginTop: 8 }}>{mev?.ok === true ? display(mev.status, "STATUS UNKNOWN") : "DATA UNAVAILABLE · " + display(mev?.reasonCode, "mev_state_unavailable")}</Text>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: theme.spacing.md }}>
      <Metric label="Enabled" value={display(mev?.enabled)} /><Metric label="Mode" value={display(mev?.mode)} /><Metric label="WebSocket" value={display(mev?.connected)} /><Metric label="Pending sample count" value={display(mev?.pendingCount)} />
    </View>
    <Text style={{ color: theme.colors.textFaint, marginTop: theme.spacing.md, ...theme.typography.body }}>Risk scores are defensive telemetry only. Pending mempool observations are not opportunities, submissions, executions or settlements.</Text>
  </SurfaceCard>;
}

function RiskIndicators({ mev }: { mev: any }) {
  const theme = useTheme();
  return <SurfaceCard glow="none">
    <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Defensive risk indicators</Text>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: theme.spacing.md }}>
      <Metric label="Risk P50" value={display(mev?.sandwichRiskP50)} /><Metric label="Risk P90" value={display(mev?.sandwichRiskP90)} /><Metric label="High-risk ratio" value={display(mev?.highRiskRatio)} /><Metric label="Observed at" value={mev?.observedTsMs ? new Date(mev.observedTsMs).toLocaleString() : "Unavailable"} />
    </View>
    {mev?.lastError ? <Text style={{ color: theme.colors.danger, marginTop: theme.spacing.md }}>Monitor error: {mev.lastError}</Text> : null}
  </SurfaceCard>;
}

function BlockspaceConditions({ blockspace }: { blockspace: any }) {
  const theme = useTheme();
  return <SurfaceCard glow="none">
    <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Blockspace conditions</Text>
    <Text style={{ color: theme.colors.textMuted, marginTop: 6 }}>{blockspaceStatus(blockspace)}</Text>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: theme.spacing.md }}>
      <Metric label="Enabled" value={display(blockspace?.enabled)} /><Metric label="Mode" value={display(blockspace?.mode)} /><Metric label="Lane" value={display(blockspace?.lane)} /><Metric label="Competition pressure" value={display(blockspace?.summary?.competitionPressure)} />
    </View>
    <Text style={{ color: theme.colors.textFaint, marginTop: theme.spacing.md, ...theme.typography.mono }}>Observed at · {formatObservedAt(blockspace?.observedTsMs)}</Text>
  </SurfaceCard>;
}

function PendingSampleRow({ item }: { item: any }) {
  const theme = useTheme();
  return <View style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: theme.colors.border, marginTop: 8 }}>
    <Text style={{ color: theme.colors.text, ...theme.typography.mono }}>{shortHash(item.hash)}</Text>
    <Text style={{ color: theme.colors.textFaint, marginTop: 4 }}>Selector {display(item.selector)} · tags {(item.tags ?? []).join(", ") || "none returned"}</Text>
    {item.precisionWarnings?.length ? <Text style={{ color: theme.colors.warn, marginTop: 4 }}>{item.precisionWarnings.join(", ")}</Text> : null}
  </View>;
}

function PendingSample({ samples }: { samples: any[] }) {
  const theme = useTheme();
  return <SurfaceCard glow="none">
    <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Pending mempool sample</Text>
    <Text style={{ color: theme.colors.textMuted, marginTop: 6 }}>{samples.length} observations returned by the MEV read model. This bounded sample is not a transaction queue controlled by mobile.</Text>
    {samples.length ? samples.slice(0, 8).map((item, index) => <PendingSampleRow key={item.hash ?? String(index)} item={item} />) : <Text style={{ color: theme.colors.textFaint, marginTop: 10 }}>No pending sample was returned.</Text>}
  </SurfaceCard>;
}

function SimulationRow({ item }: { item: any }) {
  const theme = useTheme();
  return <View style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: theme.colors.border, marginTop: 8 }}>
    <Text style={{ color: theme.colors.text, fontWeight: "900" }}>{item.title ?? item.family ?? "MEV opportunity"}</Text>
    <Text style={{ color: theme.colors.textFaint, marginTop: 4, ...theme.typography.mono }}>Simulation {display(item.simulationEvidence?.simulationId)} · deterministic {display(item.simulationEvidence?.deterministic)} · reverted {display(item.simulationEvidence?.reverted)}</Text>
  </View>;
}

function SimulationEvidence({ opportunities }: { opportunities: any[] }) {
  const theme = useTheme();
  const simulated = opportunities.filter((item) => Boolean(item.simulationEvidence?.simulationId));
  return <SurfaceCard glow="none">
    <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Canonical simulation evidence</Text>
    <Text style={{ color: theme.colors.textMuted, marginTop: 6 }}>MEV-family opportunities returned: {opportunities.length} · carrying simulation IDs: {simulated.length}</Text>
    {simulated.slice(0, 5).map((item, index) => <SimulationRow key={item.simulationEvidence?.simulationId ?? String(index)} item={item} />)}
    {!simulated.length ? <Text style={{ color: theme.colors.textFaint, marginTop: 10 }}>No MEV-family simulation evidence with a simulation ID was present in the current canonical snapshot.</Text> : null}
  </SurfaceCard>;
}

function SettlementRow({ item }: { item: any }) {
  const theme = useTheme();
  return <View style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: theme.colors.border, marginTop: 8 }}>
    <Text style={{ color: theme.colors.text, fontWeight: "900" }}>{shortHash(item.txHash)}</Text>
    <Text style={{ color: theme.colors.textFaint, marginTop: 4 }}>{display(item.status)} · {item.settlementVerified === true ? "SETTLEMENT VERIFIED" : "NOT SETTLEMENT VERIFIED"}</Text>
    {item.settlementVerified === true && item.realizedNetProfitUsd !== undefined ? <Text style={{ color: theme.colors.text, marginTop: 4 }}>{"Realized net · $" + item.realizedNetProfitUsd.toFixed(2)}</Text> : null}
  </View>;
}

function SettlementActivity({ activity }: { activity: any[] }) {
  const theme = useTheme();
  const settled = activity.filter((item) => item.settlementVerified === true);
  return <SurfaceCard glow="none">
    <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Canonical execution and settlement</Text>
    <Text style={{ color: theme.colors.textMuted, marginTop: 6 }}>MEV-attributed activity records: {activity.length} · settlement-verified records: {settled.length}</Text>
    {activity.slice(0, 8).map((item, index) => <SettlementRow key={item.txHash ?? item.executionId ?? String(index)} item={item} />)}
    {!activity.length ? <Text style={{ color: theme.colors.textFaint, marginTop: 10 }}>No MEV-attributed transaction records were returned by the canonical activity projection.</Text> : null}
    <Text style={{ color: theme.colors.textFaint, marginTop: theme.spacing.md, ...theme.typography.body }}>Submitted and pending records are not settled profit. Realized economics are shown only when the canonical activity record explicitly marks settlement verified.</Text>
  </SurfaceCard>;
}

export function MevIntelligenceScreen() {
  const theme = useTheme();
  const cc = useCommandCenter();
  const { mev, blockspace, opportunities, activity, pendingSamples } = selectMevData(cc.canonicalSnapshot);

  return (
    <ScrollView style={pageShellStyle(theme)} contentContainerStyle={pageContentContainerStyle(theme, 40)}>
      <TopStatusBar title="MEV Intelligence" subtitle="Defensive mempool telemetry, blockspace and canonical evidence" rightTag={cc.canonicalFreshness.toUpperCase()} live={cc.source === "backend"} />
      <MevMonitor mev={mev} />
      <View style={{ height: theme.spacing.md }} />
      <RiskIndicators mev={mev} />
      <View style={{ height: theme.spacing.md }} />
      <BlockspaceConditions blockspace={blockspace} />
      <View style={{ height: theme.spacing.md }} />
      <PendingSample samples={pendingSamples} />
      <View style={{ height: theme.spacing.md }} />
      <SimulationEvidence opportunities={opportunities} />
      <View style={{ height: theme.spacing.md }} />
      <SettlementActivity activity={activity} />
      <Pressable onPress={() => void cc.refresh()} style={{ marginTop: theme.spacing.md, paddingVertical: 12, borderRadius: theme.radii.md, backgroundColor: theme.colors.surface2, alignItems: "center" }}>
        <Text style={{ color: theme.colors.text, fontWeight: "900" }}>Refresh canonical telemetry</Text>
      </Pressable>
    </ScrollView>
  );
}
