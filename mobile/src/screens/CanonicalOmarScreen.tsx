import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useTheme } from '../utils/useTheme';
import { pageContentContainerStyle, pageShellStyle } from '../utils/layout';
import { SurfaceCard } from '../components/v2/SurfaceCard';
import { OperatorScreenHeader, StatusBadge } from '../components/v2/OperatorPrimitives';
import { useCommandCenter } from '../commandCenter/useCommandCenter';

export function CanonicalOmarScreen() {
  const theme = useTheme();
  const cc = useCommandCenter();
  const feed = {
    snapshot: cc.canonicalSnapshot,
    freshness: cc.canonicalFreshness,
    error: cc.canonicalError,
    loading: cc.canonicalLoading,
  };
  const omar = feed.snapshot?.omar;
  const decisions = feed.snapshot?.activity.decisions ?? [];

  return (
    <ScrollView style={pageShellStyle(theme)} contentContainerStyle={pageContentContainerStyle(theme, 40)}>
      <OperatorScreenHeader title="OMAR" subtitle="Recommendation and learning intelligence. Not the canonical decision or settlement authority." sourceTag="CANONICAL READ MODEL" freshness={feed.freshness} loading={feed.loading} error={feed.error} countLabel={decisions.length + " recent decisions"} />
      <View style={{ height: theme.spacing.md }} />

      <SurfaceCard glow="violet">
        <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Current recommendation</Text>
        <Text style={{ color: theme.colors.text, fontSize: 22, fontWeight: '900', marginTop: 10 }}>{omar?.recommendation ?? omar?.action ?? 'No recommendation available'}</Text>
        <Text style={{ color: theme.colors.textMuted, marginTop: 8 }}>Mode: {omar?.mode ?? 'unknown'} · size preference: {omar?.sizePreference == null ? '—' : `${omar.sizePreference.toFixed(2)}x`} · gas: {omar?.gasPreference ?? '—'}</Text>
      </SurfaceCard>

      <View style={{ height: theme.spacing.md }} />
      <SurfaceCard glow="none">
        <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Learning gate</Text>
        <View style={{ marginTop: 8 }}><StatusBadge tone={omar?.learningEligible ? "confirmed" : "pending"} label={omar?.learningEligible ? "LEARNING ELIGIBLE" : "LEARNING NOT ELIGIBLE"} /></View>
        <Text style={{ color: theme.colors.textFaint, marginTop: 6 }}>Reason: {omar?.learningReasonCode ?? 'awaiting canonical settlement truth'}</Text>
        <Text style={{ color: theme.colors.textFaint, marginTop: 6 }}>Last decision: {omar?.lastDecisionId ?? '—'}</Text>
      </SurfaceCard>

      <View style={{ height: theme.spacing.md }} />
      <SurfaceCard glow="none">
        <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>Recent decision lineage</Text>
        {decisions.length === 0 ? <Text style={{ color: theme.colors.textMuted, marginTop: 8 }}>No recent XAI decisions returned.</Text> : decisions.slice(0, 8).map((decision, index) => (
          <View key={decision.decisionId ?? String(index)} style={{ marginTop: 10, padding: 10, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
            <Text style={{ color: theme.colors.text, fontWeight: '900' }}>{decision.decisionId ?? 'decision unavailable'}</Text>
            <Text style={{ color: theme.colors.textFaint, marginTop: 4 }}>{decision.action ?? '—'} · {decision.strategyFamily ?? '—'} · expected {decision.expectedNetProfitUsd == null ? '—' : `$${decision.expectedNetProfitUsd.toFixed(2)}`}</Text>
          </View>
        ))}
      </SurfaceCard>
    </ScrollView>
  );
}
