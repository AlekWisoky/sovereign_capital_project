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
function marketplaceHeaderMessage(snapshot: any): string {
  if (!snapshot || snapshot.ok !== true) {
    return "DATA UNAVAILABLE · " + display(snapshot?.reasonCode, "marketplace_read_failed");
  }
  if (snapshot.enabled === false) {
    return "Marketplace intake is disabled by backend policy.";
  }
  return display(snapshot.status, "Backend marketplace snapshot available.");
}
function primitiveFields(value: Readonly<Record<string, unknown>> | undefined, limit = 5): string[] {
  if (!value) return [];
  return Object.entries(value).filter(([, item]) => ["string", "number", "boolean"].includes(typeof item)).slice(0, limit).map(([key, item]) => key + ": " + display(item));
}
function usd(value: number | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? "$" + value.toFixed(2) : "—";
}

function MarketplaceHeader({ snapshot, freshness, itemCount, refresh }: { snapshot: any; freshness: string; itemCount: number; refresh: () => void }) {
  const theme = useTheme();
  const message = marketplaceHeaderMessage(snapshot);
  return <SurfaceCard glow="violet">
    <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Marketplace authority</Text>
    <Text style={{ color: theme.colors.textMuted, marginTop: 8, ...theme.typography.body }}>{message}</Text>
    <Text style={{ color: theme.colors.textFaint, marginTop: 8, ...theme.typography.mono }}>CANONICAL FEED · {freshness.toUpperCase()} · {itemCount} submissions</Text>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: theme.spacing.md }}>
      <AuthorityMetric label="Promotion authority" value={display(snapshot?.contract?.canonicalPromotionAuthority)} />
      <AuthorityMetric label="Execution authority" value={display(snapshot?.contract?.executionAuthority)} />
    </View>
    <Text style={{ color: theme.colors.textFaint, marginTop: theme.spacing.md, ...theme.typography.body }}>Read-only operator surface. Strategy identity is strategyId; it is not decisionId. Review, promotion, retirement and capital commitment remain backend-owned. The current backend exposes no direct marketplace-to-Auto candidate ingestion. A future strategy must pass canonical promotion, engine registration and separate backend admission; a marketplace submission never executes directly.</Text>
    <Pressable onPress={refresh} style={{ marginTop: theme.spacing.md, paddingVertical: 11, borderRadius: theme.radii.md, backgroundColor: theme.colors.surface2, alignItems: "center" }}>
      <Text style={{ color: theme.colors.text, fontWeight: "900" }}>Refresh canonical snapshot</Text>
    </Pressable>
  </SurfaceCard>;
}

function AuthorityMetric({ label, value }: { label: string; value: string }) {
  const theme = useTheme();
  return <View style={{ flex: 1, minWidth: 140 }}><Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>{label}</Text><Text style={{ color: theme.colors.text, marginTop: 4, fontWeight: "800" }}>{value}</Text></View>;
}

function PrimeProjection({ projection }: { projection: any }) {
  const theme = useTheme();
  return <SurfaceCard glow="none">
    <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Prime and sleeve projection</Text>
    <Text style={{ color: theme.colors.textMuted, marginTop: 6 }}>Projection availability: {projection.ok === true ? "AVAILABLE" : "UNAVAILABLE"}{projection.reasonCode ? " · " + projection.reasonCode : ""}</Text>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: theme.spacing.md }}>
      <AuthorityMetric label="Prime state" value={projection.primeState?.stateReady === true ? "READY" : projection.primeState?.stateReady === false ? "NOT READY" : "UNKNOWN"} />
      <AuthorityMetric label="Capacity" value={usd(projection.primeState?.capacityUsd)} />
      <AuthorityMetric label="Borrowed" value={usd(projection.primeState?.borrowedUsd)} />
    </View>
  </SurfaceCard>;
}

function EmptyState({ title, message }: { title: string; message: string }) {
  const theme = useTheme();
  return <SurfaceCard glow="none"><Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>{title}</Text><Text style={{ color: theme.colors.textMuted, marginTop: 8 }}>{message}</Text></SurfaceCard>;
}

function Identity({ label, value }: { label: string; value: string }) {
  const theme = useTheme();
  return <View style={{ flex: 1, minWidth: 130 }}><Text style={{ color: theme.colors.textFaint, fontSize: 11 }}>{label}</Text><Text selectable style={{ color: theme.colors.text, marginTop: 4, ...theme.typography.mono }}>{value}</Text></View>;
}

function FieldList({ title, fields, empty }: { title: string; fields: string[]; empty?: string }) {
  const theme = useTheme();
  if (!fields.length) return empty ? <Text style={{ color: theme.colors.textFaint, marginTop: theme.spacing.md }}>{empty}</Text> : null;
  return <><Text style={{ color: theme.colors.text, fontWeight: "900", marginTop: theme.spacing.md }}>{title}</Text>{fields.map((entry) => <Text key={entry} style={{ color: theme.colors.textFaint, marginTop: 4, ...theme.typography.mono }}>{entry}</Text>)}</>;
}

function SubmissionSummary({ item }: { item: any }) {
  const theme = useTheme();
  return <>
    <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>{display(item.title, display(item.strategyId, "Strategy submission"))}</Text>
    <Text style={{ color: theme.colors.textMuted, marginTop: 6 }}>{display(item.family, "Family unavailable")} · {display(item.stage, "Stage unavailable")}</Text>
    {item.thesis ? <Text style={{ color: theme.colors.textMuted, marginTop: 8 }}>{item.thesis}</Text> : null}
  </>;
}

function SubmissionGovernance({ item }: { item: any }) {
  const theme = useTheme();
  return <Text style={{ color: theme.colors.textMuted, marginTop: theme.spacing.md }}>Contributor: {display(item.contributor)} · Review: {display(item.reviewState)} · Governance: {display(item.governanceStatus)}</Text>;
}

function SubmissionSleeveProjection({ item, sleeve }: { item: any; sleeve: any }) {
  const theme = useTheme();
  return <>
    <Text style={{ color: theme.colors.text, fontWeight: "900" }}>Canonical sleeve projection</Text>
    <Text style={{ color: theme.colors.textMuted, marginTop: 6 }}>Status: {display(sleeve?.capitalSleeveStatus ?? item.capitalSleeveStatus)} · Prime committed: {usd(sleeve?.primeCommittedUsd)}</Text>
    <Text style={{ color: theme.colors.textMuted, marginTop: 4 }}>Verified settlements: {display(sleeve?.verifiedSettlementCount)} · Settled count: {display(sleeve?.settledCount)}</Text>
    <Text style={{ color: theme.colors.textMuted, marginTop: 4 }}>Expected net: {usd(sleeve?.expectedNetUsd)} · Realized net: {usd(sleeve?.realizedNetUsd)} · Expectation error: {usd(sleeve?.expectationErrorUsd)}</Text>
  </>;
}

function SubmissionCard({ item, sleeve }: { item: any; sleeve: any }) {
  const theme = useTheme();
  const evidence = primitiveFields(item.evidence, 5);
  const economics = primitiveFields(item.expectedEconomics, 4);
  return <View style={{ marginBottom: theme.spacing.md }}><SurfaceCard glow="none">
    <SubmissionSummary item={item} />
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: theme.spacing.md }}>
      <Identity label="Strategy ID" value={display(item.strategyId)} />
      <Identity label="Submission ID" value={display(item.submissionId)} />
    </View>
    <SubmissionGovernance item={item} />
    <View style={{ height: 1, backgroundColor: theme.colors.border, marginVertical: theme.spacing.md }} />
    <SubmissionSleeveProjection item={item} sleeve={sleeve} />
    <FieldList title="Expected economics · backend fields" fields={economics} />
    <FieldList title="Evidence · backend fields" fields={evidence} empty="No primitive evidence fields were returned for this submission." />
    {item.promotionReason ? <Text style={{ color: theme.colors.textFaint, marginTop: theme.spacing.md }}>Backend promotion reason: {item.promotionReason}</Text> : null}
  </SurfaceCard></View>;
}

function SubmissionList({ items, sleeves }: { items: any[]; sleeves: any }) {
  return <>{items.map((item, index) => (
    <SubmissionCard key={item.submissionId ?? item.strategyId ?? String(index)} item={item} sleeve={item.strategyId ? sleeves[item.strategyId] : undefined} />
  ))}</>;
}

function MarketplaceBody({ snapshot, items, sleeves }: { snapshot: any; items: any[]; sleeves: any }) {
  if (!snapshot || snapshot.ok !== true) {
    return <EmptyState title="Marketplace data unavailable" message="The current canonical response does not contain a usable marketplace projection. No candidate or sleeve values are inferred." />;
  }
  if (items.length === 0) {
    return <EmptyState title="No submissions returned" message="The marketplace read succeeded but returned no strategy submissions." />;
  }
  return <SubmissionList items={items} sleeves={sleeves} />;
}

export function AlphaMarketplaceScreen() {
  const theme = useTheme();
  const cc = useCommandCenter();
  const snapshot = cc.canonicalSnapshot?.alphaMarketplace;
  const items = snapshot?.items ?? [];
  const sleeves = snapshot?.sleeveProjection?.sleeves ?? {};

  return (
    <ScrollView style={pageShellStyle(theme)} contentContainerStyle={pageContentContainerStyle(theme, 40)}>
      <TopStatusBar title="Alpha Marketplace" subtitle="Strategy evidence, governance and backend-owned lifecycle" rightTag={cc.canonicalFreshness.toUpperCase()} live={cc.source === "backend"} />
      <MarketplaceHeader snapshot={snapshot} freshness={cc.canonicalFreshness} itemCount={items.length} refresh={() => void cc.refresh()} />
      {snapshot?.sleeveProjection ? <><View style={{ height: theme.spacing.md }} /><PrimeProjection projection={snapshot.sleeveProjection} /></> : null}
      <View style={{ height: theme.spacing.md }} />
      <MarketplaceBody snapshot={snapshot} items={items} sleeves={sleeves} />
    </ScrollView>
  );
}
