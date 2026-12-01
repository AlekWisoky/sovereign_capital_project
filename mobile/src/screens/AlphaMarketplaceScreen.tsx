import React from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { SurfaceCard } from "../components/v2/SurfaceCard";
import { TopStatusBar } from "../components/cc/TopStatusBar";
import { useCommandCenter } from "../commandCenter/useCommandCenter";
import { pageContentContainerStyle, pageShellStyle } from "../utils/layout";
import { useTheme } from "../utils/useTheme";

function display(value: unknown, fallback = "Unavailable"): string {
  if (typeof value === "string" && value.trim()) return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "YES" : "NO";
  return fallback;
}
function primitiveFields(value: Readonly<Record<string, unknown>> | undefined, limit = 5): string[] {
  if (!value) return [];
  return Object.entries(value).filter(([, item]) => ["string", "number", "boolean"].includes(typeof item)).slice(0, limit).map(([key, item]) => key + ": " + display(item));
}
function usd(value: number | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? "$" + value.toFixed(2) : "—";
}

export function AlphaMarketplaceScreen() {
  const theme = useTheme();
  const cc = useCommandCenter();
  const snapshot = cc.canonicalSnapshot?.alphaMarketplace;
  const items = snapshot?.items ?? [];
  const sleeves = snapshot?.sleeveProjection?.sleeves ?? {};
  const unavailable = !snapshot || snapshot.ok !== true;
  const disabled = snapshot?.enabled === false;

  return (
    <ScrollView style={pageShellStyle(theme)} contentContainerStyle={pageContentContainerStyle(theme, 40)}>
      <TopStatusBar title="Alpha Marketplace" subtitle="Strategy evidence, governance and backend-owned lifecycle" rightTag={cc.canonicalFreshness.toUpperCase()} live={cc.source === "backend"} />
      <SurfaceCard glow="violet">
        <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Marketplace authority</Text>
        <Text style={{ color: theme.colors.textMuted, marginTop: 8, ...theme.typography.body }}>
          {unavailable ? "DATA UNAVAILABLE · " + display(snapshot?.reasonCode, cc.canonicalError || "marketplace_read_failed") : disabled ? "Marketplace intake is disabled by backend policy." : display(snapshot?.status, "Backend marketplace snapshot available.")}
        </Text>
        <Text style={{ color: theme.colors.textFaint, marginTop: 8, ...theme.typography.mono }}>CANONICAL FEED · {cc.canonicalFreshness.toUpperCase()} · {items.length} submissions</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: theme.spacing.md }}>
          <View style={{ flex: 1, minWidth: 140 }}>
            <Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>Promotion authority</Text>
            <Text style={{ color: theme.colors.text, marginTop: 4, fontWeight: "800" }}>{display(snapshot?.contract?.canonicalPromotionAuthority)}</Text>
          </View>
          <View style={{ flex: 1, minWidth: 140 }}>
            <Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>Execution authority</Text>
            <Text style={{ color: theme.colors.text, marginTop: 4, fontWeight: "800" }}>{display(snapshot?.contract?.executionAuthority)}</Text>
          </View>
        </View>
        <Text style={{ color: theme.colors.textFaint, marginTop: theme.spacing.md, ...theme.typography.body }}>
          Read-only operator surface. Strategy identity is strategyId; it is not decisionId. Review, promotion, retirement and capital commitment remain backend-owned.
        </Text>
        <Pressable onPress={() => void cc.refresh()} style={{ marginTop: theme.spacing.md, paddingVertical: 11, borderRadius: theme.radii.md, backgroundColor: theme.colors.surface2, alignItems: "center" }}>
          <Text style={{ color: theme.colors.text, fontWeight: "900" }}>Refresh canonical snapshot</Text>
        </Pressable>
      </SurfaceCard>

      {snapshot?.sleeveProjection ? (
        <>
          <View style={{ height: theme.spacing.md }} />
          <SurfaceCard glow="none">
            <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Prime and sleeve projection</Text>
            <Text style={{ color: theme.colors.textMuted, marginTop: 6 }}>Projection availability: {snapshot.sleeveProjection.ok === true ? "AVAILABLE" : "UNAVAILABLE"}{snapshot.sleeveProjection.reasonCode ? " · " + snapshot.sleeveProjection.reasonCode : ""}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: theme.spacing.md }}>
              <View style={{ flex: 1, minWidth: 120 }}>
                <Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>Prime state</Text>
                <Text style={{ color: theme.colors.text, marginTop: 4, fontWeight: "800" }}>{snapshot.sleeveProjection.primeState?.stateReady === true ? "READY" : snapshot.sleeveProjection.primeState?.stateReady === false ? "NOT READY" : "UNKNOWN"}</Text>
              </View>
              <View style={{ flex: 1, minWidth: 120 }}>
                <Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>Capacity</Text>
                <Text style={{ color: theme.colors.text, marginTop: 4, fontWeight: "800" }}>{usd(snapshot.sleeveProjection.primeState?.capacityUsd)}</Text>
              </View>
              <View style={{ flex: 1, minWidth: 120 }}>
                <Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>Borrowed</Text>
                <Text style={{ color: theme.colors.text, marginTop: 4, fontWeight: "800" }}>{usd(snapshot.sleeveProjection.primeState?.borrowedUsd)}</Text>
              </View>
            </View>
          </SurfaceCard>
        </>
      ) : null}

      <View style={{ height: theme.spacing.md }} />
      {unavailable || disabled ? (
        <SurfaceCard glow="none">
          <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>{unavailable ? "Marketplace data unavailable" : "Marketplace intake disabled"}</Text>
          <Text style={{ color: theme.colors.textMuted, marginTop: 8 }}>{unavailable ? "The current canonical response does not contain a usable marketplace projection. No candidate or sleeve values are inferred." : "The backend reports that new marketplace intake is disabled. Existing backend policy remains authoritative."}</Text>
        </SurfaceCard>
      ) : items.length === 0 ? (
        <SurfaceCard glow="none">
          <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>No submissions returned</Text>
          <Text style={{ color: theme.colors.textMuted, marginTop: 8 }}>The marketplace read succeeded but returned no strategy submissions.</Text>
        </SurfaceCard>
      ) : items.map((item, index) => {
        const sleeve = item.strategyId ? sleeves[item.strategyId] : undefined;
        const evidence = primitiveFields(item.evidence, 5);
        const economics = primitiveFields(item.expectedEconomics, 4);
        return (
          <View key={item.submissionId ?? item.strategyId ?? String(index)} style={{ marginBottom: theme.spacing.md }}>
            <SurfaceCard glow="none">
              <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>{display(item.title, display(item.strategyId, "Strategy submission"))}</Text>
              <Text style={{ color: theme.colors.textMuted, marginTop: 6 }}>{display(item.family, "Family unavailable")} · {display(item.stage, "Stage unavailable")}</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: theme.spacing.md }}>
                <View style={{ flex: 1, minWidth: 130 }}>
                  <Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>Strategy ID</Text>
                  <Text selectable style={{ color: theme.colors.text, marginTop: 4, ...theme.typography.mono }}>{display(item.strategyId)}</Text>
                </View>
                <View style={{ flex: 1, minWidth: 130 }}>
                  <Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>Submission ID</Text>
                  <Text selectable style={{ color: theme.colors.text, marginTop: 4, ...theme.typography.mono }}>{display(item.submissionId)}</Text>
                </View>
              </View>
              <Text style={{ color: theme.colors.textMuted, marginTop: theme.spacing.md }}>Contributor: {display(item.contributor)} · Review: {display(item.reviewState)} · Governance: {display(item.governanceStatus)}</Text>
              {item.thesis ? <Text style={{ color: theme.colors.textMuted, marginTop: 8 }}>{item.thesis}</Text> : null}
              <View style={{ height: 1, backgroundColor: theme.colors.border, marginVertical: theme.spacing.md }} />
              <Text style={{ color: theme.colors.text, fontWeight: "900" }}>Canonical sleeve projection</Text>
              <Text style={{ color: theme.colors.textMuted, marginTop: 6 }}>Status: {display(sleeve?.capitalSleeveStatus ?? item.capitalSleeveStatus)} · Prime committed: {usd(sleeve?.primeCommittedUsd)}</Text>
              <Text style={{ color: theme.colors.textMuted, marginTop: 4 }}>Verified settlements: {display(sleeve?.verifiedSettlementCount)} · Settled count: {display(sleeve?.settledCount)}</Text>
              <Text style={{ color: theme.colors.textMuted, marginTop: 4 }}>Expected net: {usd(sleeve?.expectedNetUsd)} · Realized net: {usd(sleeve?.realizedNetUsd)} · Expectation error: {usd(sleeve?.expectationErrorUsd)}</Text>
              {economics.length ? (
                <>
                  <Text style={{ color: theme.colors.text, fontWeight: "900", marginTop: theme.spacing.md }}>Expected economics · backend fields</Text>
                  {economics.map((entry) => <Text key={entry} style={{ color: theme.colors.textFaint, marginTop: 4, ...theme.typography.mono }}>{entry}</Text>)}
                </>
              ) : null}
              {evidence.length ? (
                <>
                  <Text style={{ color: theme.colors.text, fontWeight: "900", marginTop: theme.spacing.md }}>Evidence · backend fields</Text>
                  {evidence.map((entry) => <Text key={entry} style={{ color: theme.colors.textFaint, marginTop: 4, ...theme.typography.mono }}>{entry}</Text>)}
                </>
              ) : <Text style={{ color: theme.colors.textFaint, marginTop: theme.spacing.md }}>No primitive evidence fields were returned for this submission.</Text>}
              {item.promotionReason ? <Text style={{ color: theme.colors.textFaint, marginTop: theme.spacing.md }}>Backend promotion reason: {item.promotionReason}</Text> : null}
            </SurfaceCard>
          </View>
        );
      })}
    </ScrollView>
  );
}
