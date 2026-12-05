import React from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useTheme } from '../utils/useTheme';
import { pageContentContainerStyle, pageShellStyle } from '../utils/layout';
import { SurfaceCard } from '../components/v2/SurfaceCard';
import { OperatorScreenHeader, SectionHeading, StatusBadge } from '../components/v2/OperatorPrimitives';
import { useCommandCenter } from '../commandCenter/useCommandCenter';

export function CanonicalOpportunitiesScreen() {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const cc = useCommandCenter();
  const feed = {
    snapshot: cc.canonicalSnapshot,
    freshness: cc.canonicalFreshness,
    error: cc.canonicalError,
    loading: cc.canonicalLoading,
  };
  const opportunities = feed.snapshot?.opportunities ?? [];
  const marketplace = feed.snapshot?.alphaMarketplace;
  const marketplaceItems = marketplace?.items ?? [];
  const marketplaceStatus = marketplace?.reasonCode
    ? `DATA UNAVAILABLE · ${marketplace.reasonCode}`
    : marketplace?.enabled === true
      ? `${marketplaceItems.length} candidate${marketplaceItems.length === 1 ? '' : 's'} in the internal evidence queue.`
      : marketplace?.enabled === false
        ? 'Marketplace intake is disabled by backend policy.'
        : 'Marketplace state unavailable.';

  return (
    <ScrollView style={pageShellStyle(theme)} contentContainerStyle={pageContentContainerStyle(theme, 40)}>
      <OperatorScreenHeader title="Opportunities" subtitle="Market opportunity → canonical decision → admission. Read-only canonical projection." sourceTag="CANONICAL READ MODEL" freshness={feed.freshness} loading={feed.loading} error={feed.error} countLabel={opportunities.length + " opportunities returned"} />
      <View style={{ height: theme.spacing.md }} />

      <SurfaceCard glow="none">
        <SectionHeading title="Alpha marketplace" detail="PREVIEW · READ ONLY" />
        <Text style={{ color: theme.colors.textMuted, marginTop: 6 }}>
          {marketplaceStatus}
        </Text>
        {marketplaceItems.slice(0, 5).map((item, index) => (
          <View key={String(item.strategyId ?? item.submissionId ?? index)} style={{ marginTop: 10, padding: 10, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
            <Text style={{ color: theme.colors.text, fontWeight: '900' }}>{String(item.title ?? item.strategyId ?? 'Strategy candidate')}</Text>
            <Text style={{ color: theme.colors.textFaint, marginTop: 4 }}>{String(item.family ?? 'unknown family')} · {String(item.stage ?? 'sandbox')} · {String(item.governanceStatus ?? 'pending')}</Text>
            <Text style={{ color: theme.colors.textFaint, marginTop: 3 }}>Strategy {String(item.strategyId ?? '—')} · capital {String(item.capitalSleeveStatus ?? 'unfunded')}</Text>
          </View>
        ))}
      </SurfaceCard>

      <View style={{ height: theme.spacing.md }} />
      {opportunities.length === 0 ? (
        <SurfaceCard glow="none">
          <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>No current opportunities</Text>
          <Text style={{ color: theme.colors.textMuted, marginTop: 8 }}>The backend may be unavailable, the spread surface may be empty, or all candidates may currently be blocked.</Text>
        </SurfaceCard>
      ) : opportunities.map((opp, index) => (
        <View key={opp.id ?? opp.routeId ?? String(index)} style={{ marginBottom: theme.spacing.md }}>
          <SurfaceCard glow="none">
            <Text style={{ color: theme.colors.text, fontWeight: '900', fontSize: 17 }}>{opp.title ?? opp.family ?? 'Opportunity'}</Text>
            <Text style={{ color: theme.colors.textFaint, marginTop: 4 }}>{opp.strategyFamily ?? opp.family ?? 'unknown family'} · {opp.routeId ?? 'route unavailable'}</Text>
            {opp.route?.legs?.length ? (
              <View style={{ marginTop: 10, padding: 10, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
                <Text style={{ color: theme.colors.textFaint, ...theme.typography.mono }}>ROUTE EVIDENCE · {opp.route.legs.length} LEG(S)</Text>
                {opp.route.legs.map((leg, legIndex) => (
                  <Text key={String(leg.venue ?? leg.dex ?? leg.pool ?? legIndex)} style={{ color: theme.colors.textMuted, marginTop: 5, ...theme.typography.body }}>
                    {leg.venue ?? leg.dex ?? leg.pool ?? "Venue unavailable"} · {leg.tokenIn ?? "?"} → {leg.tokenOut ?? "?"}
                  </Text>
                ))}
              </View>
            ) : null}
            {opp.simulationEvidence?.simulationId ? (
              <Text style={{ color: theme.colors.textFaint, marginTop: 8, ...theme.typography.mono }}>
                SIMULATION · {opp.simulationEvidence.simulationId}{opp.simulationEvidence.forkBlock == null ? "" : " · fork " + opp.simulationEvidence.forkBlock}
              </Text>
            ) : null}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
              <Metric label="Expected gross" value={opp.expectedGrossProfitUsd == null ? '—' : `$${opp.expectedGrossProfitUsd.toFixed(2)}`} theme={theme} />
              <Metric label="Expected net" value={opp.expectedNetProfitUsd == null ? '—' : `$${opp.expectedNetProfitUsd.toFixed(2)}`} theme={theme} />
              <Metric label="ROI" value={opp.expectedRoiPct == null ? '—' : `${opp.expectedRoiPct.toFixed(2)}%`} theme={theme} />
              <Metric label="Confidence" value={opp.confidence == null ? '—' : `${(opp.confidence * 100).toFixed(0)}%`} theme={theme} />
              <Metric label="Required capital" value={opp.requiredCapitalUsd == null ? '—' : `$${opp.requiredCapitalUsd.toLocaleString()}`} theme={theme} />
            </View>
            <View style={{ marginTop: 12 }}>
              <StatusBadge tone={opp.blocked ? "blocked" : opp.admitted ? "confirmed" : "pending"} label={opp.blocked ? "BLOCKED" : opp.admitted ? "ADMITTED" : "AWAITING CANONICAL ADMISSION"} />
              {opp.blocked && opp.reasonCodes?.length ? <Text style={{ color: theme.colors.danger, marginTop: 5 }}>{opp.reasonCodes.join(", ")}</Text> : null}
            </View>
            {opp.decisionId ? (
              <TouchableOpacity
                onPress={() => navigation.getParent()?.navigate('DecisionDetail', { decisionId: opp.decisionId })}
                style={{ marginTop: 14, padding: 12, borderRadius: theme.radii.md, backgroundColor: theme.colors.surface2, borderWidth: 1, borderColor: theme.colors.border }}
              >
                <Text style={{ color: theme.colors.cyan, fontWeight: '900' }}>View canonical decision</Text>
              </TouchableOpacity>
            ) : null}
          </SurfaceCard>
        </View>
      ))}
    </ScrollView>
  );
}

function Metric({ label, value, theme }: { label: string; value: string; theme: ReturnType<typeof useTheme> }) {
  return (
    <View style={{ minWidth: 130, flexGrow: 1, padding: 10, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
      <Text style={{ color: theme.colors.textFaint, fontSize: 11, fontWeight: '800' }}>{label}</Text>
      <Text style={{ color: theme.colors.text, marginTop: 5, fontWeight: '900' }}>{value}</Text>
    </View>
  );
}
