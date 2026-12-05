import React from "react";
import { View, Text } from "react-native";
import { useTheme } from "../../utils/useTheme";
import type { DataFreshness } from "../../domain/canonical";
import { TopStatusBar } from "../cc/TopStatusBar";
import { sanitizeDiagnosticText } from "../../api/diagnosticSanitizer";

type StatusTone = "fresh" | "degraded" | "stale" | "unavailable" | "blocked" | "pending" | "confirmed" | "settled" | "neutral";

function toneColor(tone: StatusTone, theme: ReturnType<typeof useTheme>) {
  switch (tone) {
    case "fresh":
    case "confirmed":
      return theme.colors.cyan;
    case "degraded":
    case "stale":
    case "pending":
      return theme.colors.warn;
    case "blocked":
      return theme.colors.danger;
    case "settled":
      return theme.colors.good;
    default:
      return theme.colors.neutral;
  }
}

export function StatusBadge({ tone, label }: { tone: StatusTone; label: string }) {
  const theme = useTheme();
  const glyph = tone === "fresh" ? "●" : tone === "degraded" ? "◐" : tone === "stale" ? "○" : tone === "blocked" ? "■" : tone === "pending" ? "⏳" : tone === "confirmed" ? "✓" : tone === "settled" ? "✓✓" : tone === "unavailable" ? "⊘" : "•";
  const color = toneColor(tone, theme);
  return (
    <View style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 9, paddingVertical: 5, borderRadius: theme.radii.pill, borderWidth: 1, borderColor: color, backgroundColor: theme.colors.surface1 }}>
      <Text style={{ color, ...theme.typography.mono }}>{glyph} {label}</Text>
    </View>
  );
}

export function SectionHeading({ title, detail }: { title: string; detail?: string }) {
  const theme = useTheme();
  return (
    <View style={{ marginBottom: theme.spacing.sm, flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap", gap: theme.spacing.xs }}>
      <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>{title}</Text>
      {detail ? <Text style={{ color: theme.colors.textFaint, ...theme.typography.mono }}>{detail}</Text> : null}
    </View>
  );
}

export function OperatorScreenHeader(props: {
  title: string;
  subtitle?: string;
  sourceTag: string;
  rightTag?: string;
  freshness?: DataFreshness;
  loading?: boolean;
  error?: string;
  countLabel?: string;
}) {
  const theme = useTheme();
  const freshness = props.freshness;
  const freshnessTone: StatusTone = freshness ?? "unavailable";
  const freshnessLabel = freshness ? freshness.toUpperCase() : "NOT REPORTED";
  const requestLabel = props.error ? "READ FAILED" : props.loading ? "SYNCING…" : "READ COMPLETE";
  const requestColor = props.error ? theme.colors.danger : props.loading ? theme.colors.textFaint : theme.colors.neutral;
  const safeError = sanitizeDiagnosticText(props.error);

  return (
    <View>
      <TopStatusBar title={props.title} subtitle={props.subtitle} rightTag={props.rightTag ?? props.sourceTag} />
      <View style={{ marginTop: theme.spacing.sm, padding: theme.spacing.sm, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: theme.spacing.sm }}>
          {freshness ? <StatusBadge tone={freshnessTone} label={freshnessLabel} /> : <Text style={{ color: theme.colors.textFaint, ...theme.typography.mono }}>FRESHNESS NOT EXPOSED BY THIS READ MODEL</Text>}
          <Text style={{ color: requestColor, ...theme.typography.mono }}>{requestLabel}</Text>
        </View>
        {props.countLabel ? <Text style={{ color: theme.colors.textMuted, marginTop: theme.spacing.xs, ...theme.typography.body }}>{props.countLabel}</Text> : null}
        {safeError ? <Text accessibilityRole="alert" style={{ color: theme.colors.danger, marginTop: theme.spacing.xs, ...theme.typography.mono }}>{safeError}</Text> : null}
      </View>
    </View>
  );
}
