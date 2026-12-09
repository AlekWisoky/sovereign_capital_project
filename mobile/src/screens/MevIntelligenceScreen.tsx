import React from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { SurfaceCard } from "../components/v2/SurfaceCard";
import { SectionHeading } from "../components/v2/OperatorPrimitives";
import { MevMonitor, RiskIndicators } from "../components/mev/MevOverview";
import { PendingSample, SimulationEvidence } from "../components/mev/MevEvidence";
import { BlockspaceConditions } from "../components/mev/BlockspaceConditions";
import { SettlementActivity } from "../components/mev/SettlementActivity";
import { TopStatusBar } from "../components/cc/TopStatusBar";
import { useCommandCenter } from "../commandCenter/useCommandCenter";
import { pageContentContainerStyle, pageShellStyle } from "../utils/layout";
import { useTheme } from "../utils/useTheme";

function isMevFamily(family?: string): boolean {
  return /mev|flash[_-]?arb|flash[_-]?loan/i.test(family ?? "");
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

function MevPipelineSummary({ opportunities }: { opportunities: any[] }) {
  const theme = useTheme();
  const admitted = opportunities.filter((item) => item.admitted === true).length;
  const blocked = opportunities.filter((item) => item.blocked === true).length;
  const simulationPassed = opportunities.filter((item) => item.simulationGate?.ok === true).length;
  return (
    <SurfaceCard glow="none">
      <SectionHeading title="MEV / flash-arbitrage candidate path" detail="BACKEND-CONTROLLED AUTO PIPELINE" />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: theme.spacing.md }}>
        <View style={{ minWidth: 90, flexGrow: 1 }}>
          <Text style={{ color: theme.colors.textFaint, ...theme.typography.mono }}>CANDIDATES</Text>
          <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>{opportunities.length}</Text>
        </View>
        <View style={{ minWidth: 90, flexGrow: 1 }}>
          <Text style={{ color: theme.colors.textFaint, ...theme.typography.mono }}>ADMITTED</Text>
          <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>{admitted}</Text>
        </View>
        <View style={{ minWidth: 90, flexGrow: 1 }}>
          <Text style={{ color: theme.colors.textFaint, ...theme.typography.mono }}>BLOCKED</Text>
          <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>{blocked}</Text>
        </View>
        <View style={{ minWidth: 90, flexGrow: 1 }}>
          <Text style={{ color: theme.colors.textFaint, ...theme.typography.mono }}>SIM GATE PASS</Text>
          <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>{simulationPassed}</Text>
        </View>
      </View>
      <Text style={{ color: theme.colors.textMuted, marginTop: 10 }}>MEV and flash-arbitrage candidates are projected from the canonical backend snapshot. Engine admission and deterministic simulation precede the shared decision path; capital, governance, live authority and execution remain backend-owned.</Text>
    </SurfaceCard>
  );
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
      <MevPipelineSummary opportunities={opportunities} />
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
