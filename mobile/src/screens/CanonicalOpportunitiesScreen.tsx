import React, { useEffect, useRef, useState } from 'react';
import { FlatList, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useTheme } from '../utils/useTheme';
import { pageContentContainerStyle, pageShellStyle } from '../utils/layout';
import { SurfaceCard } from '../components/v2/SurfaceCard';
import { OperatorScreenHeader, SectionHeading, StatusBadge } from '../components/v2/OperatorPrimitives';
import { useCommandCenter } from '../commandCenter/useCommandCenter';
import { describeCanonicalRoute } from '../domain/routePresentation';
import { getInlOpportunityExplanation, type InlOpportunityExplanation } from '../api/inl';
import { useStore } from '../state/store';
import type { Opportunity, RouteLeg, SimulationEvidence, SimulationScenarioResult } from '../domain/canonical';

export function CanonicalOpportunitiesScreen() {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const cc = useCommandCenter();
  const store = useStore();
  const [inlExplanation, setInlExplanation] = useState<InlOpportunityExplanation | null>(null);
  const [inlLoadingId, setInlLoadingId] = useState<string | null>(null);
  const [inlError, setInlError] = useState<{ opportunityId: string; message: string } | null>(null);
  const inlRequestToken = useRef(0);
  useEffect(() => () => { inlRequestToken.current += 1; }, []);
  useEffect(() => {
    inlRequestToken.current += 1;
    setInlExplanation(null);
    setInlError(null);
    setInlLoadingId(null);
  }, [store.state.baseUrl, store.state.adminKey]);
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

  async function loadInlExplanation(opportunityId: string) {
    const identity = String(opportunityId ?? '').trim();
    if (!identity) return;
    const token = ++inlRequestToken.current;
    setInlLoadingId(identity);
    setInlError(null);
    setInlExplanation(null);
    if (!store.state.baseUrl) {
      setInlError({ opportunityId: identity, message: 'backend_url_not_configured' });
      setInlLoadingId(null);
      return;
    }
    try {
      const result = await getInlOpportunityExplanation(
        store.state.baseUrl,
        identity,
        store.state.adminKey || undefined,
      );
      if (token === inlRequestToken.current) setInlExplanation(result);
    } catch (error) {
      if (token === inlRequestToken.current) {
        const message = error instanceof Error ? error.message : 'inl_explanation_unavailable';
        setInlError({ opportunityId: identity, message: message.slice(0, 120) });
      }
    } finally {
      if (token === inlRequestToken.current) setInlLoadingId(null);
    }
  }

  return (
    <FlatList
      style={pageShellStyle(theme)}
      contentContainerStyle={pageContentContainerStyle(theme, 40)}
      data={opportunities}
      keyExtractor={(opp, index) => String(opp.id ?? opp.routeId ?? index)}
      initialNumToRender={8}
      maxToRenderPerBatch={8}
      windowSize={7}
      removeClippedSubviews
      refreshing={feed.loading}
      onRefresh={() => void cc.refresh()}
      ListHeaderComponent={
        <>
          <OperatorScreenHeader title="Opportunities" subtitle="Market opportunity → canonical decision → admission. Backend-owned read model; refresh is polling, not execution authority." sourceTag="CANONICAL READ MODEL" freshness={feed.freshness} loading={feed.loading} error={feed.error} countLabel={opportunities.length + " opportunities returned"} />
          <View style={{ height: theme.spacing.md }} />
          <SurfaceCard glow="none">
            <SectionHeading title="Alpha marketplace" detail="PREVIEW · READ ONLY" />
            <Text style={{ color: theme.colors.textMuted, marginTop: 6 }}>{marketplaceStatus}</Text>
            <Text style={{ color: theme.colors.textFaint, marginTop: 6 }}>The current backend does not expose direct marketplace-to-Auto candidate ingestion. A future strategy must pass canonical promotion, engine registration and separate backend admission; a marketplace submission never executes directly.</Text>
            {marketplaceItems.slice(0, 5).map((item, index) => (
              <View key={String(item.strategyId ?? item.submissionId ?? index)} style={{ marginTop: 10, padding: 10, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
                <Text style={{ color: theme.colors.text, fontWeight: '900' }}>{String(item.title ?? item.strategyId ?? 'Strategy candidate')}</Text>
                <Text style={{ color: theme.colors.textFaint, marginTop: 4 }}>{String(item.family ?? 'unknown family')} · {String(item.stage ?? 'sandbox')} · {String(item.governanceStatus ?? 'pending')}</Text>
                <Text style={{ color: theme.colors.textFaint, marginTop: 3 }}>Strategy {String(item.strategyId ?? '—')} · capital {String(item.capitalSleeveStatus ?? 'unfunded')}</Text>
              </View>
            ))}
          </SurfaceCard>
          <View style={{ height: theme.spacing.md }} />
          <SectionHeading title="Virtualized opportunity feed" detail="CANONICAL SNAPSHOT · NOT A BUNDLE/RELAY EVENT STREAM" />
          <Text style={{ color: theme.colors.textFaint, marginTop: 5, marginBottom: 10 }}>Rows use backend-supplied opportunity, route, simulation and admission evidence. Per-event dispatch time, builder bids, bundle hashes, raw transaction traces and outbid outcomes are not exposed by this read contract and are not fabricated.</Text>
        </>
      }
      ListEmptyComponent={
        <SurfaceCard glow="none">
          <Text style={{ color: theme.colors.text, ...theme.typography.h1 }}>No current opportunities</Text>
          <Text style={{ color: theme.colors.textMuted, marginTop: 8 }}>The backend may be unavailable, the spread surface may be empty, or all candidates may currently be blocked. An empty result is not proof that discovery is healthy.</Text>
        </SurfaceCard>
      }
      renderItem={({ item: opp }) => (
        <View style={{ marginBottom: theme.spacing.md }}>
          <SurfaceCard glow="none">
            <Text style={{ color: theme.colors.text, fontWeight: '900', fontSize: 17 }}>{opp.title ?? opp.family ?? 'Opportunity'}</Text>
            <Text style={{ color: theme.colors.textFaint, marginTop: 4 }}>{opp.strategyFamily ?? opp.family ?? 'unknown family'} · {opp.id ?? 'opportunity identity unavailable'}</Text>
            <View style={{ marginTop: 9, flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
              <StatusBadge tone={opp.blocked ? "blocked" : opp.admitted ? "confirmed" : "pending"} label={opp.blocked ? "BLOCKED" : opp.admitted ? "ADMITTED" : "AWAITING ADMISSION"} />
              {opp.simulationGate?.ok === true ? <StatusBadge tone="confirmed" label="SIMULATION GATE PASS" /> : null}
              {opp.simulationGate?.ok === false ? <StatusBadge tone="blocked" label="SIMULATION GATE BLOCKED" /> : null}
            </View>
            {opp.blocked && opp.reasonCodes?.length ? <Text style={{ color: theme.colors.danger, marginTop: 6 }}>{opp.reasonCodes.join(', ')}</Text> : null}
            {opp.route ? <RouteInspector opportunity={opp} theme={theme} /> : (
              <View style={{ marginTop: 12, padding: 12, borderRadius: theme.radii.md, backgroundColor: theme.colors.surface1, borderWidth: 1, borderColor: theme.colors.border }}>
                <SectionHeading title="Route evidence" detail="NOT PROVIDED BY CANONICAL OPPORTUNITY" />
                <Text style={{ color: theme.colors.textFaint, marginTop: 5 }}>Route legs are unavailable. No route is synthesized in the mobile client.</Text>
              </View>
            )}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
              <Metric label="Expected net · USD" value={usd(opp.expectedNetProfitUsd)} theme={theme} />
              <Metric label="Expected gross · USD" value={usd(opp.expectedGrossProfitUsd)} theme={theme} />
              <Metric label="ROI" value={percent(opp.expectedRoiPct)} theme={theme} />
              <Metric label="Success probability" value={probability(opp.pSuccess ?? opp.confidence)} theme={theme} />
              <Metric label="Required capital · USD" value={usd(opp.requiredCapitalUsd)} theme={theme} />
            </View>
            {opp.decisionId ? (
              <TouchableOpacity
                onPress={() => navigation.getParent()?.navigate('DecisionDetail', { decisionId: opp.decisionId })}
                accessibilityRole="button"
                accessibilityLabel={`Open canonical decision ${opp.decisionId}`}
                style={{ marginTop: 14, padding: 12, borderRadius: theme.radii.md, backgroundColor: theme.colors.surface2, borderWidth: 1, borderColor: theme.colors.border }}
              >
                <Text style={{ color: theme.colors.cyan, fontWeight: '900' }}>Inspect canonical lifecycle</Text>
                <Text style={{ color: theme.colors.textFaint, marginTop: 3, ...theme.typography.mono }}>{opp.decisionId}</Text>
              </TouchableOpacity>
            ) : <Text style={{ color: theme.colors.textFaint, marginTop: 12 }}>Canonical decision identity not supplied for this opportunity.</Text>}

            {opp.id ? (
              <TouchableOpacity
                onPress={() => void loadInlExplanation(String(opp.id))}
                accessibilityRole="button"
                accessibilityLabel={`Explain opportunity ${opp.id} with INL`}
                style={{ marginTop: 10, padding: 12, borderRadius: theme.radii.md, backgroundColor: theme.colors.surface2, borderWidth: 1, borderColor: theme.colors.border }}
              >
                <Text style={{ color: theme.colors.violet, fontWeight: '900' }}>{inlLoadingId === opp.id ? 'Loading INL explanation…' : 'Explain opportunity with INL'}</Text>
                <Text style={{ color: theme.colors.textFaint, marginTop: 3 }}>Advisory evidence only · no admission or execution authority</Text>
              </TouchableOpacity>
            ) : null}
            {inlError && inlError.opportunityId === opp.id ? (
              <Text style={{ color: theme.colors.warn, marginTop: 8 }}>
                {inlError.message === 'inl_opportunity_not_found' ? 'No current INL explanation is available for this opportunity.' : `INL explanation unavailable · ${inlError.message}`}
              </Text>
            ) : null}
            {inlExplanation && inlExplanation.opportunity_id === opp.id ? <InlExplanationPanel explanation={inlExplanation} theme={theme} /> : null}
          </SurfaceCard>
        </View>
      )}
    />
  );
}

function InlExplanationPanel({ explanation, theme }: { explanation: InlOpportunityExplanation; theme: ReturnType<typeof useTheme> }) {
  const strategy = explanation.why_this_strategy;
  const confidence = explanation.show_regime_confidence;
  const risk = explanation.explain_risk_path;
  return (
    <View style={{ marginTop: 12, padding: 12, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.violet, backgroundColor: theme.colors.surface1 }}>
      <SectionHeading title="INL opportunity explanation" detail="ADVISORY ONLY" />
      <Field label="Strategy" value={explanation.strategy} theme={theme} />
      <Field label="Regime" value={strategy?.regime} theme={theme} />
      <Field label="Regime confidence label" value={confidence?.label} theme={theme} />
      <Field label="Regime confidence · raw" value={confidence?.confidence == null ? undefined : String(confidence.confidence)} theme={theme} />
      <Field label="Margin ratio · raw" value={strategy?.margin_ratio == null ? undefined : String(strategy.margin_ratio)} theme={theme} />
      <Field label="Success probability · raw" value={strategy?.p_success == null ? undefined : String(strategy.p_success)} theme={theme} />
      <Field label="Expected value · wei" value={strategy?.ev_wei} theme={theme} />
      <Field label="Consensus score · raw" value={strategy?.consensus_score == null ? undefined : String(strategy.consensus_score)} theme={theme} />
      <Field label="Route legs" value={strategy?.legs == null ? undefined : String(strategy.legs)} theme={theme} />
      <Field label="MEV risk · raw" value={risk?.mev_risk == null ? undefined : String(risk.mev_risk)} theme={theme} />
      <Field label="Gas mode" value={risk?.gas_mode} theme={theme} />
      <Field label="Safety evidence fields" value={risk?.safety ? String(Object.keys(risk.safety).length) : undefined} theme={theme} />
      <Field label="Intent ID" value={explanation.intent_id || undefined} theme={theme} />
      <Text style={{ color: theme.colors.textFaint, marginTop: 8 }}>INL is recommendation and explanation only. This response does not admit, size, authorize, execute, settle, or promote the opportunity.</Text>
    </View>
  );
}

function RouteInspector({ opportunity, theme }: { opportunity: Opportunity; theme: ReturnType<typeof useTheme> }) {
  const route = opportunity.route;
  if (!route) return null;
  const topology = describeCanonicalRoute(route);
  return (
    <View style={{ marginTop: 12, padding: 12, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
      <SectionHeading title="Flash-arbitrage route" detail={topology.label} />
      <Text style={{ color: theme.colors.textFaint, marginTop: 5, ...theme.typography.mono }}>ROUTE ID · {route.routeId ?? opportunity.routeId ?? 'NOT SUPPLIED'} · {topology.legCount} LEG(S)</Text>
      {topology.tokenPath.length > 0 ? (
        <Text style={{ color: theme.colors.cyan, marginTop: 8, fontWeight: '900' }}>{topology.tokenPath.join('  →  ')}</Text>
      ) : null}
      {!topology.isContinuous && topology.legCount > 1 ? (
        <Text style={{ color: theme.colors.warn, marginTop: 6 }}>Route continuity cannot be verified from the supplied token fields.</Text>
      ) : null}
      <View style={{ marginTop: 9, padding: 9, borderRadius: theme.radii.sm, backgroundColor: theme.colors.surface2 }}>
        <Field label="Admission" value={opportunity.blocked ? 'BLOCKED' : opportunity.admitted ? 'ADMITTED' : 'NOT REPORTED'} theme={theme} />
        <Field label="Flash-loan provider" value="NOT EXPOSED BY CURRENT OPPORTUNITY CONTRACT" theme={theme} />
        <Field label="Provider premium / fee source" value="NOT EXPOSED BY CURRENT OPPORTUNITY CONTRACT" theme={theme} />
        <Field label="Gas / builder tip breakdown" value="NOT EXPOSED BY CURRENT OPPORTUNITY CONTRACT" theme={theme} />
        <Field label="Executable status" value="NOT EXPOSED BY CURRENT OPPORTUNITY CONTRACT" theme={theme} />
        <Field label="Private/public/protected routing" value="NOT EXPOSED BY CURRENT OPPORTUNITY CONTRACT" theme={theme} />
        <Text style={{ color: theme.colors.textFaint, marginTop: 6 }}>Admission and simulation do not imply executable authorization. No client-side status is inferred.</Text>
      </View>
      {route.legs.map((leg, index) => <RouteLegRow key={`${route.routeId ?? opportunity.id ?? 'route'}-${index}`} leg={leg} index={index} theme={theme} />)}
      {opportunity.simulationEvidence ? <SimulationEvidencePanel evidence={opportunity.simulationEvidence} theme={theme} /> : (
        <Text style={{ color: theme.colors.textFaint, marginTop: 10 }}>Simulation evidence not supplied by this opportunity projection.</Text>
      )}
    </View>
  );
}

function RouteLegRow({ leg, index, theme }: { leg: RouteLeg; index: number; theme: ReturnType<typeof useTheme> }) {
  return (
    <View style={{ marginTop: 10, padding: 10, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.bg1 }}>
      <Text style={{ color: theme.colors.text, fontWeight: '900' }}>LEG {index + 1} · {leg.venue ?? leg.dex ?? 'VENUE NOT REPORTED'}</Text>
      <Text style={{ color: theme.colors.textMuted, marginTop: 4 }}>{leg.tokenIn ?? 'TOKEN IN —'} → {leg.tokenOut ?? 'TOKEN OUT —'}</Text>
      {leg.pool ? <Field label="Pool" value={leg.pool} theme={theme} /> : null}
      <Field label="Amount in · raw units" value={leg.amountIn} theme={theme} />
      <Field label="Quoted output · raw units" value={leg.quotedAmountOut} theme={theme} />
      <Field label="Minimum output · raw units" value={leg.minOut} theme={theme} />
      <Field label="Fee · backend value" value={leg.fee == null ? undefined : String(leg.fee)} theme={theme} />
      <Field label="Slippage reserve · raw units" value={leg.slippageReserve} theme={theme} />
    </View>
  );
}

function SimulationEvidencePanel({ evidence, theme }: { evidence: SimulationEvidence; theme: ReturnType<typeof useTheme> }) {
  return (
    <View style={{ marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: theme.colors.border }}>
      <SectionHeading title="Simulation evidence" detail="OBSERVATION ONLY · NOT EXECUTION AUTHORITY" />
      <Field label="Simulation ID" value={evidence.simulationId} theme={theme} />
      <Field label="Deterministic" value={evidence.deterministic == null ? undefined : evidence.deterministic ? 'YES' : 'NO'} theme={theme} />
      <Field label="Fork block" value={evidence.forkBlock == null ? undefined : String(evidence.forkBlock)} theme={theme} />
      <Field label="Scenario digest" value={evidence.scenarioDigest} theme={theme} />
      <Field label="Pre-state root" value={evidence.preStateRoot} theme={theme} />
      <Field label="Post-state root" value={evidence.postStateRoot} theme={theme} />
      <Field label="Reverted" value={evidence.reverted == null ? undefined : evidence.reverted ? 'YES' : 'NO'} theme={theme} />
      {evidence.economics ? (
        <>
          <Field label="Simulation expected profit · USD" value={usd(evidence.economics.expectedRealizedProfitUsd)} theme={theme} />
          <Field label="Gross asset delta · USD" value={usd(evidence.economics.grossAssetDeltaUsd)} theme={theme} />
          <Field label="Gas cost · USD" value={usd(evidence.economics.gasCostUsd)} theme={theme} />
          <Field label="Borrow cost · USD" value={usd(evidence.economics.borrowCostUsd)} theme={theme} />
        </>
      ) : null}
      {(evidence.scenarioResults ?? []).map((scenario, index) => <ScenarioRow key={`scenario-${index}`} scenario={scenario} index={index} theme={theme} />)}
    </View>
  );
}

function ScenarioRow({ scenario, index, theme }: { scenario: SimulationScenarioResult; index: number; theme: ReturnType<typeof useTheme> }) {
  return (
    <View style={{ marginTop: 8, padding: 9, borderRadius: theme.radii.sm, backgroundColor: theme.colors.surface2 }}>
      <Text style={{ color: theme.colors.text, fontWeight: '800' }}>SCENARIO {index + 1}</Text>
      <Field label="Gas multiplier" value={multiplier(scenario.gasMultiplier)} theme={theme} />
      <Field label="Liquidity multiplier" value={multiplier(scenario.liquidityMultiplier)} theme={theme} />
      <Field label="Oracle multiplier" value={multiplier(scenario.oracleMultiplier)} theme={theme} />
      <Field label="Conflict checked" value={scenario.conflictChecked == null ? undefined : scenario.conflictChecked ? 'YES' : 'NO'} theme={theme} />
      <Field label="Reverted" value={scenario.reverted == null ? undefined : scenario.reverted ? 'YES' : 'NO'} theme={theme} />
      <Field label="Simulated expected profit · USD" value={usd(scenario.economics?.expectedRealizedProfitUsd)} theme={theme} />
      <Field label="Gas cost · USD" value={usd(scenario.economics?.gasCostUsd)} theme={theme} />
    </View>
  );
}

function Field({ label, value, theme }: { label: string; value?: string; theme: ReturnType<typeof useTheme> }) {
  return <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10, marginTop: 5 }}>
    <Text style={{ color: theme.colors.textFaint, flex: 1 }}>{label}</Text>
    <Text selectable style={{ color: theme.colors.textMuted, flex: 1, textAlign: 'right', ...theme.typography.mono }}>{value ?? '—'}</Text>
  </View>;
}

function Metric({ label, value, theme }: { label: string; value: string; theme: ReturnType<typeof useTheme> }) {
  return (
    <View style={{ minWidth: 130, flexGrow: 1, padding: 10, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface1 }}>
      <Text style={{ color: theme.colors.textFaint, fontSize: 11, fontWeight: '800' }}>{label}</Text>
      <Text style={{ color: theme.colors.text, marginTop: 5, fontWeight: '900' }}>{value}</Text>
    </View>
  );
}

function usd(value?: number): string {
  return value == null ? '—' : `$${value.toFixed(2)}`;
}
function percent(value?: number): string {
  return value == null ? '—' : `${value.toFixed(2)}%`;
}
function probability(value?: number): string {
  return value == null ? '—' : `${(value <= 1 ? value * 100 : value).toFixed(1)}%`;
}
function multiplier(value?: number): string {
  return value == null ? '—' : `${value.toFixed(3)}x`;
}
