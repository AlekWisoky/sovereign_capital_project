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

function Metric({ label, value }: { label: string; value: string }) {
  const theme = useTheme();
  return <View style={{ flex: 1, minWidth: 120 }}><Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>{label}</Text><Text style={{ color: theme.colors.text, marginTop: 4, fontWeight: "900" }}>{value}</Text></View>;
}

export function BlockspaceConditions({ blockspace }: { blockspace: any }) {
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
