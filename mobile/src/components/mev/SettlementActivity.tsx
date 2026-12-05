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

function SettlementRow({ item }: { item: any }) {
  const theme = useTheme();
  return <View style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: theme.colors.border, marginTop: 8 }}>
    <Text style={{ color: theme.colors.text, fontWeight: "900" }}>{shortHash(item.txHash)}</Text>
    <Text style={{ color: theme.colors.textFaint, marginTop: 4 }}>{display(item.status)} · {item.settlementVerified === true ? "SETTLEMENT VERIFIED" : "NOT SETTLEMENT VERIFIED"}</Text>
    {item.settlementVerified === true && item.realizedNetProfitUsd !== undefined ? <Text style={{ color: theme.colors.text, marginTop: 4 }}>{"Realized net · $" + item.realizedNetProfitUsd.toFixed(2)}</Text> : null}
  </View>;
}

export function SettlementActivity({ activity }: { activity: any[] }) {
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
