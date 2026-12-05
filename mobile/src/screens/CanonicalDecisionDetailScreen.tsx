import React, { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { RouteProp, useRoute } from '@react-navigation/native';
import { useTheme } from '../utils/useTheme';
import { pageContentContainerStyle, pageShellStyle } from '../utils/layout';
import { SurfaceCard } from '../components/v2/SurfaceCard';
import { OperatorScreenHeader, SectionHeading, StatusBadge } from '../components/v2/OperatorPrimitives';
import { getCanonicalDecisionLifecycle, type CanonicalDecisionLifecycleDetail, type CanonicalLifecycleStage } from '../api/canonicalLifecycle';
import { useStore } from '../state/store';

export type DecisionDetailRouteParams = { DecisionDetail: { decisionId: string } };
type Route = RouteProp<DecisionDetailRouteParams, 'DecisionDetail'>;

export function CanonicalDecisionDetailScreen() {
  const theme = useTheme();
  const route = useRoute<Route>();
  const { state } = useStore();
  const [detail, setDetail] = useState<CanonicalDecisionLifecycleDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setDetail(null);
    void getCanonicalDecisionLifecycle({
      baseUrl: state.baseUrl,
      decisionId: route.params.decisionId,
      adminKey: state.role === 'operator' ? state.adminKey : undefined,
    }).then((value) => {
      if (active) setDetail(value);
    }).catch((value: unknown) => {
      if (active) setError(value instanceof Error ? value.message : String(value));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [route.params.decisionId, state.adminKey, state.baseUrl, state.role]);

  const freshness = error ? 'unavailable' : detail?.sourceStatus.decisionAudit === 'available' ? 'fresh' : 'degraded';

  return (
    <ScrollView style={pageShellStyle(theme)} contentContainerStyle={pageContentContainerStyle(theme, 40)}>
      <OperatorScreenHeader
        title="Canonical lifecycle"
        subtitle="Exact decision identity joined to the canonical settlement ledger. Missing stages remain unavailable."
        sourceTag="XAI AUDIT + FUND LEDGER"
        freshness={freshness}
        loading={loading}
        error={error}
        countLabel={detail?.settlementVerified ? 'Settlement verified' : 'Read-only evidence'}
      />
      <Text selectable style={{ color: theme.colors.textFaint, marginTop: 8, ...theme.typography.mono }}>{route.params.decisionId}</Text>
      {loading ? <View style={{ padding: 24, alignItems: 'center' }}><ActivityIndicator /></View> : null}
      {error ? <Text accessibilityRole="alert" style={{ color: theme.colors.danger, marginTop: 12 }}>{error}</Text> : null}
      {detail ? (
        <>
          <View style={{ height: theme.spacing.md }} />
          <SurfaceCard glow="none">
            <SectionHeading title="Lifecycle progression" detail="BACKEND EVIDENCE ONLY" />
            <Text style={{ color: theme.colors.textFaint, marginTop: 5 }}>Opportunity → Decision → Governance → Admission → Sizing → Execution → Receipt → Settlement → Realized economics → Expectation error → OMAR → Attribution</Text>
            {detail.stages.map((item) => <LifecycleStageRow key={item.key} item={item} theme={theme} />)}
          </SurfaceCard>

          <View style={{ height: theme.spacing.md }} />
          <SurfaceCard glow="none">
            <SectionHeading title="Canonical identity" detail="IDENTIFIERS ARE NEVER SUBSTITUTED" />
            <Line label="decision_id" value={detail.requestedDecisionId} theme={theme} />
            <Line label="opportunity_id" value={detail.opportunityId} theme={theme} />
            <Line label="route_id" value={detail.routeId} theme={theme} />
            <Line label="strategy_id" value={detail.strategyId} theme={theme} />
            <Line label="strategy label" value={detail.strategyLabel} theme={theme} />
            <Line label="action" value={detail.action} theme={theme} />
          </SurfaceCard>

          <View style={{ height: theme.spacing.md }} />
          <SurfaceCard glow="none">
            <SectionHeading title="Settlement economics" detail="REALIZED VALUES REQUIRE VERIFIED SETTLEMENT" />
            <Line label="Expected net · USD" value={usd(detail.expectedNetUsd)} theme={theme} />
            <Line label="Realized net · USD" value={detail.settlementVerified ? usd(detail.realizedNetUsd) : 'WITHHELD · NOT VERIFIED'} theme={theme} />
            <Line label="Expectation error · USD" value={detail.settlementVerified ? usd(detail.expectationErrorUsd) : 'WITHHELD · NOT VERIFIED'} theme={theme} />
            <View style={{ marginTop: 10 }}>
              <StatusBadge tone={detail.settlementVerified ? 'settled' : 'neutral'} label={detail.settlementVerified ? 'CANONICAL SETTLEMENT VERIFIED' : 'SETTLEMENT NOT VERIFIED'} />
            </View>
          </SurfaceCard>

          <View style={{ height: theme.spacing.md }} />
          <SurfaceCard glow="none">
            <SectionHeading title="Read-source reconciliation" detail="EXISTING BACKEND CONTRACTS ONLY" />
            <Line label="XAI decision audit" value={detail.sourceStatus.decisionAudit.replace(/_/g, ' ').toUpperCase()} theme={theme} />
            <Line label="Canonical settlement projection" value={detail.sourceStatus.canonicalSettlement.replace(/_/g, ' ').toUpperCase()} theme={theme} />
            {detail.sourceErrors.map((sourceError, index) => <Text key={index} style={{ color: theme.colors.warn, marginTop: 7 }}>{sourceError}</Text>)}
            <Text style={{ color: theme.colors.textFaint, marginTop: 10 }}>A missing ledger match is not treated as a failed trade or a successful settlement. Correlation IDs and transaction hashes are not used as fallback decision identities.</Text>
          </SurfaceCard>
        </>
      ) : null}
    </ScrollView>
  );
}

function LifecycleStageRow({ item, theme }: { item: CanonicalLifecycleStage; theme: ReturnType<typeof useTheme> }) {
  const tone = item.state === 'blocked' ? 'blocked'
    : item.state === 'verified' ? 'settled'
      : item.state === 'allowed' || item.state === 'recorded' ? 'confirmed'
        : item.state === 'unverified' ? 'pending' : 'neutral';
  return (
    <View style={{ marginTop: 10, padding: 11, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text style={{ color: theme.colors.text, fontWeight: '900', flex: 1 }}>{item.label}</Text>
        <StatusBadge tone={tone} label={item.state.toUpperCase()} />
      </View>
      {item.identity ? <Text selectable style={{ color: theme.colors.cyan, marginTop: 5, ...theme.typography.mono }}>{item.identity}</Text> : null}
      {item.detail ? <Text style={{ color: theme.colors.textMuted, marginTop: 5 }}>{item.detail}</Text> : null}
      {item.reasonCodes?.length ? <Text style={{ color: theme.colors.danger, marginTop: 5 }}>{item.reasonCodes.join(', ')}</Text> : null}
      {item.observedAtMs ? <Text style={{ color: theme.colors.textFaint, marginTop: 5, ...theme.typography.mono }}>{new Date(item.observedAtMs).toISOString()}</Text> : null}
    </View>
  );
}

function Line({ label, value, theme }: { label: string; value: unknown; theme: ReturnType<typeof useTheme> }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
      <Text style={{ color: theme.colors.textFaint, flex: 1 }}>{label}</Text>
      <Text selectable style={{ color: theme.colors.text, fontWeight: '800', flex: 1, textAlign: 'right' }}>{String(value ?? '—')}</Text>
    </View>
  );
}

function usd(value?: number): string {
  return value == null ? '—' : `$${value.toFixed(2)}`;
}
