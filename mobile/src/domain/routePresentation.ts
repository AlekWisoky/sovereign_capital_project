import type { CanonicalRoute, RouteLeg } from './canonical';

export type RouteTopology = {
  legCount: number;
  label: string;
  isClosedLoop: boolean;
  isContinuous: boolean;
  tokenPath: string[];
};

function token(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function sameToken(left: unknown, right: unknown): boolean {
  const a = token(left);
  const b = token(right);
  if (!a || !b) return false;
  const isAddress = (value: string) => /^0x[0-9a-f]{40}$/i.test(value);
  if (isAddress(a) && isAddress(b)) return a.toLowerCase() === b.toLowerCase();
  return a === b;
}

function hasContinuousEdges(legs: RouteLeg[]): boolean {
  if (legs.length === 0) return false;
  for (let index = 0; index < legs.length; index += 1) {
    const leg = legs[index];
    if (!token(leg.tokenIn) || !token(leg.tokenOut)) return false;
    if (index > 0 && !sameToken(legs[index - 1].tokenOut, leg.tokenIn)) return false;
  }
  return true;
}

function isClosedTokenCycle(legs: RouteLeg[], continuous: boolean): boolean {
  if (!continuous || legs.length === 0) return false;
  return sameToken(legs[0].tokenIn, legs[legs.length - 1].tokenOut);
}

function topologyLabel(legCount: number, closedLoop: boolean): string {
  switch (legCount) {
    case 2:
      return closedLoop ? 'TWO-LEG CLOSED LOOP' : 'TWO-LEG ROUTE';
    case 3:
      return closedLoop ? 'TRIANGULAR · THREE-HOP LOOP' : 'THREE-LEG ROUTE';
    default:
      return legCount > 0 ? `${legCount}-LEG ROUTE` : 'ROUTE TOPOLOGY UNAVAILABLE';
  }
}

function continuousTokenPath(legs: RouteLeg[], continuous: boolean): string[] {
  if (!continuous || legs.length === 0) return [];
  return [token(legs[0].tokenIn), ...legs.map((leg) => token(leg.tokenOut))];
}

/**
 * Describes only the topology explicitly supplied by the backend.
 * It never creates, repairs, reorders, or optimizes route legs.
 */
export function describeCanonicalRoute(route: CanonicalRoute): RouteTopology {
  const legs = Array.isArray(route.legs) ? route.legs : [];
  const isContinuous = hasContinuousEdges(legs);
  const isClosedLoop = isClosedTokenCycle(legs, isContinuous);
  return {
    legCount: legs.length,
    label: topologyLabel(legs.length, isClosedLoop),
    isClosedLoop,
    isContinuous,
    tokenPath: continuousTokenPath(legs, isContinuous),
  };
}
