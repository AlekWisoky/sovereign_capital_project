import React from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { MevMonitor, RiskIndicators } from "../components/mev/MevOverview";
import { PendingSample, SimulationEvidence } from "../components/mev/MevEvidence";
import { BlockspaceConditions } from "../components/mev/BlockspaceConditions";
import { SettlementActivity } from "../components/mev/SettlementActivity";
import { TopStatusBar } from "../components/cc/TopStatusBar";
import { useCommandCenter } from "../commandCenter/useCommandCenter";
import { pageContentContainerStyle, pageShellStyle } from "../utils/layout";
import { useTheme } from "../utils/useTheme";

function isMevFamily(family?: string): boolean {
  return /mev/i.test(family ?? "");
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
