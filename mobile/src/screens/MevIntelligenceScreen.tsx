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

export function MevIntelligenceScreen() {
  const theme = useTheme();
  const cc = useCommandCenter();
  const snapshot = cc.canonicalSnapshot;
  const mev = snapshot?.mev;
  const blockspace = snapshot?.blockspace;
  const opportunities = snapshot?.opportunities ?? [];
  const activity = snapshot?.activity.transactions ?? [];
  const mevOpportunities = opportunities.filter((item) => /mev/i.test(item.strategyFamily ?? item.family ?? ""));
  const simulatedOpportunities = mevOpportunities.filter((item) => Boolean(item.simulationEvidence?.simulationId));
  const mevActivity = activity.filter((item) => /mev/i.test(item.family ?? ""));
  const settledActivity = mevActivity.filter((item) => item.settlementVerified === true);
  const pendingSamples = mev?.samplePending ?? [];

  return (
    <ScrollView style={pageShellStyle(theme)} contentContainerStyle={pageContentContainerStyle(theme, 40)}>
      <TopStatusBar title="MEV Intelligence" subtitle="Defensive mempool telemetry, blockspace and canonical evidence" rightTag={cc.canonicalFreshness.toUpperCase()} live={cc.source === "backend"} />
      <SurfaceCard glow="violet">
        <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>MEV monitor</Text>
        <Text style={{ color: theme.colors.textMuted, marginTop: 8 }}>{mev?.ok === true ? display(mev.status, "STATUS UNKNOWN") : "DATA UNAVAILABLE · " + display(mev?.reasonCode, cc.canonicalError || "mev_state_unavailable")}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: theme.spacing.md }}>
          <View style={{ flex: 1, minWidth: 120 }}><Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>Enabled</Text><Text style={{ color: theme.colors.text, marginTop: 4, fontWeight: "900" }}>{display(mev?.enabled)}</Text></View>
          <View style={{ flex: 1, minWidth: 120 }}><Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>Mode</Text><Text style={{ color: theme.colors.text, marginTop: 4, fontWeight: "900" }}>{display(mev?.mode)}</Text></View>
          <View style={{ flex: 1, minWidth: 120 }}><Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>WebSocket</Text><Text style={{ color: theme.colors.text, marginTop: 4, fontWeight: "900" }}>{display(mev?.connected)}</Text></View>
          <View style={{ flex: 1, minWidth: 120 }}><Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>Pending sample count</Text><Text style={{ color: theme.colors.text, marginTop: 4, fontWeight: "900" }}>{display(mev?.pendingCount)}</Text></View>
        </View>
        <Text style={{ color: theme.colors.textFaint, marginTop: theme.spacing.md, ...theme.typography.body }}>Risk scores are defensive telemetry only. Pending mempool observations are not opportunities, submissions, executions or settlements.</Text>
      </SurfaceCard>

      <View style={{ height: theme.spacing.md }} />
      <SurfaceCard glow="none">
        <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Defensive risk indicators</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: theme.spacing.md }}>
          <View style={{ flex: 1, minWidth: 120 }}><Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>Risk P50</Text><Text style={{ color: theme.colors.text, marginTop: 4, fontWeight: "900" }}>{display(mev?.sandwichRiskP50)}</Text></View>
          <View style={{ flex: 1, minWidth: 120 }}><Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>Risk P90</Text><Text style={{ color: theme.colors.text, marginTop: 4, fontWeight: "900" }}>{display(mev?.sandwichRiskP90)}</Text></View>
          <View style={{ flex: 1, minWidth: 120 }}><Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>High-risk ratio</Text><Text style={{ color: theme.colors.text, marginTop: 4, fontWeight: "900" }}>{display(mev?.highRiskRatio)}</Text></View>
          <View style={{ flex: 1, minWidth: 120 }}><Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>Observed at</Text><Text style={{ color: theme.colors.text, marginTop: 4, fontWeight: "900" }}>{mev?.observedTsMs ? new Date(mev.observedTsMs).toLocaleString() : "Unavailable"}</Text></View>
        </View>
        {mev?.lastError ? <Text style={{ color: theme.colors.danger, marginTop: theme.spacing.md }}>Monitor error: {mev.lastError}</Text> : null}
      </SurfaceCard>

      <View style={{ height: theme.spacing.md }} />
      <SurfaceCard glow="none">
        <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Blockspace conditions</Text>
        <Text style={{ color: theme.colors.textMuted, marginTop: 6 }}>{blockspace?.ok === true ? display(blockspace.status, "STATUS UNKNOWN") : "DATA UNAVAILABLE · " + display(blockspace?.reasonCode, "blockspace_state_unavailable")}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: theme.spacing.md }}>
          <View style={{ flex: 1, minWidth: 120 }}><Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>Enabled</Text><Text style={{ color: theme.colors.text, marginTop: 4, fontWeight: "900" }}>{display(blockspace?.enabled)}</Text></View>
          <View style={{ flex: 1, minWidth: 120 }}><Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>Mode</Text><Text style={{ color: theme.colors.text, marginTop: 4, fontWeight: "900" }}>{display(blockspace?.mode)}</Text></View>
          <View style={{ flex: 1, minWidth: 120 }}><Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>Lane</Text><Text style={{ color: theme.colors.text, marginTop: 4, fontWeight: "900" }}>{display(blockspace?.lane)}</Text></View>
          <View style={{ flex: 1, minWidth: 120 }}><Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>Competition pressure</Text><Text style={{ color: theme.colors.text, marginTop: 4, fontWeight: "900" }}>{display(blockspace?.summary?.competitionPressure)}</Text></View>
        </View>
        <Text style={{ color: theme.colors.textFaint, marginTop: theme.spacing.md, ...theme.typography.mono }}>Observed at · {blockspace?.observedTsMs ? new Date(blockspace.observedTsMs).toLocaleString() : "Unavailable"}</Text>
      </SurfaceCard>

      <View style={{ height: theme.spacing.md }} />
      <SurfaceCard glow="none">
        <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Pending mempool sample</Text>
        <Text style={{ color: theme.colors.textMuted, marginTop: 6 }}>{pendingSamples.length} observations returned by the MEV read model. This bounded sample is not a transaction queue controlled by mobile.</Text>
        {pendingSamples.length ? pendingSamples.slice(0, 8).map((item, index) => (
          <View key={item.hash ?? String(index)} style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: theme.colors.border, marginTop: 8 }}>
            <Text style={{ color: theme.colors.text, ...theme.typography.mono }}>{shortHash(item.hash)}</Text>
            <Text style={{ color: theme.colors.textFaint, marginTop: 4 }}>Selector {display(item.selector)} · tags {(item.tags ?? []).join(", ") || "none returned"}</Text>
            {item.precisionWarnings?.length ? <Text style={{ color: theme.colors.warn, marginTop: 4 }}>{item.precisionWarnings.join(", ")}</Text> : null}
          </View>
        )) : <Text style={{ color: theme.colors.textFaint, marginTop: 10 }}>No pending sample was returned.</Text>}
      </SurfaceCard>

      <View style={{ height: theme.spacing.md }} />
      <SurfaceCard glow="none">
        <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Canonical simulation evidence</Text>
        <Text style={{ color: theme.colors.textMuted, marginTop: 6 }}>MEV-family opportunities returned: {mevOpportunities.length} · carrying simulation IDs: {simulatedOpportunities.length}</Text>
        {simulatedOpportunities.slice(0, 5).map((item, index) => (
          <View key={item.simulationEvidence?.simulationId ?? String(index)} style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: theme.colors.border, marginTop: 8 }}>
            <Text style={{ color: theme.colors.text, fontWeight: "900" }}>{item.title ?? item.family ?? "MEV opportunity"}</Text>
            <Text style={{ color: theme.colors.textFaint, marginTop: 4, ...theme.typography.mono }}>Simulation {display(item.simulationEvidence?.simulationId)} · deterministic {display(item.simulationEvidence?.deterministic)} · reverted {display(item.simulationEvidence?.reverted)}</Text>
          </View>
        ))}
        {!simulatedOpportunities.length ? <Text style={{ color: theme.colors.textFaint, marginTop: 10 }}>No MEV-family simulation evidence with a simulation ID was present in the current canonical snapshot.</Text> : null}
      </SurfaceCard>

      <View style={{ height: theme.spacing.md }} />
      <SurfaceCard glow="none">
        <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Canonical execution and settlement</Text>
        <Text style={{ color: theme.colors.textMuted, marginTop: 6 }}>MEV-attributed activity records: {mevActivity.length} · settlement-verified records: {settledActivity.length}</Text>
        {mevActivity.slice(0, 8).map((item, index) => (
          <View key={item.txHash ?? item.executionId ?? String(index)} style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: theme.colors.border, marginTop: 8 }}>
            <Text style={{ color: theme.colors.text, fontWeight: "900" }}>{shortHash(item.txHash)}</Text>
            <Text style={{ color: theme.colors.textFaint, marginTop: 4 }}>{display(item.status)} · {item.settlementVerified === true ? "SETTLEMENT VERIFIED" : "NOT SETTLEMENT VERIFIED"}</Text>
            {item.settlementVerified === true && item.realizedNetProfitUsd !== undefined ? <Text style={{ color: theme.colors.text, marginTop: 4 }}>{"Realized net · $" + item.realizedNetProfitUsd.toFixed(2)}</Text> : null}
          </View>
        ))}
        {!mevActivity.length ? <Text style={{ color: theme.colors.textFaint, marginTop: 10 }}>No MEV-attributed transaction records were returned by the canonical activity projection.</Text> : null}
        <Text style={{ color: theme.colors.textFaint, marginTop: theme.spacing.md, ...theme.typography.body }}>Submitted and pending records are not settled profit. Realized economics are shown only when the canonical activity record explicitly marks settlement verified.</Text>
      </SurfaceCard>

      <Pressable onPress={() => void cc.refresh()} style={{ marginTop: theme.spacing.md, paddingVertical: 12, borderRadius: theme.radii.md, backgroundColor: theme.colors.surface2, alignItems: "center" }}>
        <Text style={{ color: theme.colors.text, fontWeight: "900" }}>Refresh canonical telemetry</Text>
      </Pressable>
    </ScrollView>
  );
}
