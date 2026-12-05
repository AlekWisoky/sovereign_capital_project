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

function shortHash(hash?: string): string {
  if (!hash) return "hash unavailable";
  return hash.slice(0, 10) + "…" + hash.slice(-8);
}

function PendingSampleRow({ item }: { item: any }) {
  const theme = useTheme();
  return <View style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: theme.colors.border, marginTop: 8 }}>
    <Text style={{ color: theme.colors.text, ...theme.typography.mono }}>{shortHash(item.hash)}</Text>
    <Text style={{ color: theme.colors.textFaint, marginTop: 4 }}>Selector {display(item.selector)} · tags {(item.tags ?? []).join(", ") || "none returned"}</Text>
    {item.precisionWarnings?.length ? <Text style={{ color: theme.colors.warn, marginTop: 4 }}>{item.precisionWarnings.join(", ")}</Text> : null}
  </View>;
}

export function PendingSample({ samples }: { samples: any[] }) {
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

export function SimulationEvidence({ opportunities }: { opportunities: any[] }) {
  const theme = useTheme();
  const simulated = opportunities.filter((item) => Boolean(item.simulationEvidence?.simulationId));
  return <SurfaceCard glow="none">
    <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Canonical simulation evidence</Text>
    <Text style={{ color: theme.colors.textMuted, marginTop: 6 }}>MEV-family opportunities returned: {opportunities.length} · carrying simulation IDs: {simulated.length}</Text>
    {simulated.slice(0, 5).map((item, index) => <SimulationRow key={item.simulationEvidence?.simulationId ?? String(index)} item={item} />)}
    {!simulated.length ? <Text style={{ color: theme.colors.textFaint, marginTop: 10 }}>No MEV-family simulation evidence with a simulation ID was present in the current canonical snapshot.</Text> : null}
  </SurfaceCard>;
}
