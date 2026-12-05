import React, { useCallback, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useTheme } from '../utils/useTheme';
import { pageContentContainerStyle, pageShellStyle } from '../utils/layout';
import { SurfaceCard } from '../components/v2/SurfaceCard';
import { OperatorScreenHeader, SectionHeading, StatusBadge } from '../components/v2/OperatorPrimitives';
import { useCommandCenter } from '../commandCenter/useCommandCenter';
import { canonicalInlDailyDigest, type InlDailyDigestResponse } from '../api/canonicalContracts';
import { useStore } from '../state/store';

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function displayValue(value: unknown): string {
  if (typeof value === 'string' && value.trim()) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? 'YES' : 'NO';
  return '—';
}

function safeError(error: unknown): string {
  const message = error instanceof Error ? error.message : 'inl_digest_unavailable';
  return message.replace(/https?:\/\/\S+/g, '[endpoint]').replace(/[\r\n]/g, ' ').slice(0, 120);
}

export function CanonicalOmarScreen() {
  const theme = useTheme();
  const cc = useCommandCenter();
  const store = useStore();
  const [digest, setDigest] = useState<InlDailyDigestResponse | null>(null);
  const [digestBaseUrl, setDigestBaseUrl] = useState<string | null>(null);
  const [digestLoading, setDigestLoading] = useState(false);
  const [digestError, setDigestError] = useState<string | null>(null);
  const feed = {
    snapshot: cc.canonicalSnapshot,
    freshness: cc.canonicalFreshness,
    error: cc.canonicalError,
    loading: cc.canonicalLoading,
  };
  const omar = feed.snapshot?.omar;
  const decisions = feed.snapshot?.activity.decisions ?? [];
  const baseUrl = store.state.baseUrl;
  const adminKey = store.state.adminKey || undefined;

  useFocusEffect(
    useCallback(() => {
      let active = true;
      if (!baseUrl) {
        setDigestLoading(false);
        setDigestError('backend_url_not_configured');
        return () => { active = false; };
      }
      setDigestLoading(true);
      setDigestError(null);
      void canonicalInlDailyDigest(baseUrl, adminKey)
        .then((response) => {
          if (active) {
            setDigest(response);
            setDigestBaseUrl(baseUrl);
          }
        })
        .catch((error: unknown) => {
          if (active) setDigestError(safeError(error));
        })
        .finally(() => {
          if (active) setDigestLoading(false);
        });
      return () => { active = false; };
    }, [baseUrl, adminKey]),
  );

  const visibleDigest = digestBaseUrl === baseUrl ? digest : null;
  const pnl = record(visibleDigest?.pnl);
  const behavior = record(visibleDigest?.behaveagent);
  const blockspace = record(visibleDigest?.blockspace);
  const blockspaceSummary = record(blockspace.summary);

  return (
    <ScrollView style={pageShellStyle(theme)} contentContainerStyle={pageContentContainerStyle(theme, 40)}>
      <OperatorScreenHeader title="OMAR" subtitle="Recommendation and learning intelligence. Not the canonical decision or settlement authority." sourceTag="CANONICAL READ MODEL" freshness={feed.freshness} loading={feed.loading} error={feed.error} countLabel={decisions.length + " recent decisions"} />
      <View style={{ height: theme.spacing.md }} />

      <SurfaceCard glow="violet">
        <SectionHeading title="Current recommendation" detail="OMAR ADVISORY" />
        <Text style={{ color: theme.colors.text, fontSize: 22, fontWeight: '900', marginTop: 10 }}>{omar?.recommendation ?? omar?.action ?? 'No recommendation available'}</Text>
        <Text style={{ color: theme.colors.textMuted, marginTop: 8 }}>Mode: {omar?.mode ?? 'unknown'} · size preference: {omar?.sizePreference == null ? '—' : `${omar.sizePreference.toFixed(2)}x`} · gas: {omar?.gasPreference ?? '—'}</Text>
      </SurfaceCard>

      <View style={{ height: theme.spacing.md }} />
      <SurfaceCard glow="none">
        <SectionHeading title="Learning gate" detail="SETTLEMENT-DEPENDENT" />
        <View style={{ marginTop: 8 }}><StatusBadge tone={omar?.learningEligible ? "confirmed" : "pending"} label={omar?.learningEligible ? "LEARNING ELIGIBLE" : "LEARNING NOT ELIGIBLE"} /></View>
        <Text style={{ color: theme.colors.textFaint, marginTop: 6 }}>Reason: {omar?.learningReasonCode ?? 'awaiting canonical settlement truth'}</Text>
        <Text style={{ color: theme.colors.textFaint, marginTop: 6 }}>Last decision: {omar?.lastDecisionId ?? '—'}</Text>
      </SurfaceCard>

      <View style={{ height: theme.spacing.md }} />
      <SurfaceCard glow="none">
        <SectionHeading title="INL daily digest" detail="READ ONLY · CANONICAL PROJECTION" />
        <View style={{ marginTop: 8 }}>
          {digestLoading ? <StatusBadge tone="pending" label="REFRESHING DIGEST" /> : null}
          {visibleDigest?.ok === true ? <StatusBadge tone="confirmed" label="BACKEND DIGEST AVAILABLE" /> : null}
          {visibleDigest && visibleDigest.ok !== true ? <StatusBadge tone="unavailable" label="DIGEST UNAVAILABLE" /> : null}
          {!visibleDigest && !digestLoading ? <StatusBadge tone="unavailable" label="DIGEST UNAVAILABLE" /> : null}
        </View>
        {digestError ? <Text style={{ color: theme.colors.warn, marginTop: 8 }}>Refresh issue: {digestError}. Any prior digest is retained and is not represented as fresh.</Text> : null}
        {visibleDigest ? (
          <>
            <DigestField label="P&L sample window" value={displayValue(pnl.window)} theme={theme} />
            <DigestField label="Behavior-agent enabled" value={displayValue(behavior.enabled)} theme={theme} />
            <DigestField label="Behavior-agent confidence · raw" value={displayValue(behavior.confidence)} theme={theme} />
            <DigestField label="Blockspace status" value={displayValue(blockspace.status)} theme={theme} />
            <DigestField label="Blockspace lane" value={displayValue(blockspace.lane)} theme={theme} />
            <DigestField label="Competition pressure · raw" value={displayValue(blockspaceSummary.competition_pressure)} theme={theme} />
            <Text style={{ color: theme.colors.textFaint, marginTop: 10, ...theme.typography.mono }}>
              {visibleDigest.summaryContract?.truthFamily ?? 'truth family unavailable'} · {visibleDigest.summaryContract?.readModel ?? 'read model unavailable'}
            </Text>
          </>
        ) : (
          <Text style={{ color: theme.colors.textMuted, marginTop: 8 }}>No INL digest has been returned by the configured backend.</Text>
        )}
        <Text style={{ color: theme.colors.textFaint, marginTop: 8 }}>Digest metrics are backend-reported observations. They are not independently recomputed, do not establish realized settlement, and cannot authorize execution.</Text>
      </SurfaceCard>

      <View style={{ height: theme.spacing.md }} />
      <SurfaceCard glow="none">
        <SectionHeading title="Recent decision lineage" detail="CANONICAL DECISIONS" />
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

function DigestField({ label, value, theme }: { label: string; value: string; theme: ReturnType<typeof useTheme> }) {
  return (
    <View style={{ marginTop: 9, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
      <Text style={{ color: theme.colors.textFaint, fontSize: 11, fontWeight: '800', letterSpacing: 0.5 }}>{label}</Text>
      <Text style={{ color: theme.colors.text, marginTop: 3, fontWeight: '700' }}>{value}</Text>
    </View>
  );
}
