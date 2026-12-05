import React from "react";
import { Text, View } from "react-native";
import { SurfaceCard } from "../v2/SurfaceCard";
import { useTheme } from "../../utils/useTheme";

function display(value: unknown, fallback = "Unavailable"): string {
  if (typeof value === "string" && value.trim()) return value;
  if (typeof value === "number" && Number.isFinite(value)) return value.toFixed(3);
  if (typeof value === "boolean") return value ? "YES" : "NO";
  return fallback;
}

function Metric({ label, value }: { label: string; value: string }) {
  const theme = useTheme();
  return <View style={{ flex: 1, minWidth: 120 }}><Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>{label}</Text><Text style={{ color: theme.colors.text, marginTop: 4, fontWeight: "900" }}>{value}</Text></View>;
}

export function MevMonitor({ mev }: { mev: any }) {
  const theme = useTheme();
  const status = mev?.ok === true ? display(mev.status, "STATUS UNKNOWN") : "DATA UNAVAILABLE · " + display(mev?.reasonCode, "mev_state_unavailable");
  return <SurfaceCard glow="violet">
    <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>MEV monitor</Text>
    <Text style={{ color: theme.colors.textMuted, marginTop: 8 }}>{status}</Text>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: theme.spacing.md }}>
      <Metric label="Enabled" value={display(mev?.enabled)} /><Metric label="Mode" value={display(mev?.mode)} /><Metric label="WebSocket" value={display(mev?.connected)} /><Metric label="Pending sample count" value={display(mev?.pendingCount)} />
    </View>
    <Text style={{ color: theme.colors.textFaint, marginTop: theme.spacing.md, ...theme.typography.body }}>Risk scores are defensive telemetry only. Pending mempool observations are not opportunities, submissions, executions or settlements.</Text>
  </SurfaceCard>;
}

export function RiskIndicators({ mev }: { mev: any }) {
  const theme = useTheme();
  const observedAt = mev?.observedTsMs ? new Date(mev.observedTsMs).toLocaleString() : "Unavailable";
  return <SurfaceCard glow="none">
    <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Defensive risk indicators</Text>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: theme.spacing.md }}>
      <Metric label="Risk P50" value={display(mev?.sandwichRiskP50)} /><Metric label="Risk P90" value={display(mev?.sandwichRiskP90)} /><Metric label="High-risk ratio" value={display(mev?.highRiskRatio)} /><Metric label="Observed at" value={observedAt} />
    </View>
    {mev?.lastError ? <Text style={{ color: theme.colors.danger, marginTop: theme.spacing.md }}>Monitor error: {mev.lastError}</Text> : null}
  </SurfaceCard>;
}
