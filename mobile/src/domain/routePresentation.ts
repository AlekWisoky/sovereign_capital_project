import type { CanonicalRoute } from './canonical';

export type RouteTopology = {
  legCount: number;
  label: string;
  isClosedLoop: boolean;
  isContinuous: boolean;
  tokenPath: string[];
};

/**
 * Describes only the topology explicitly supplied by the backend.
 * It never creates, repairs, or reorders route legs.
 */
export function describeCanonicalRoute(route: CanonicalRoute): RouteTopology {
  const legs = Array.isArray(route.legs) ? route.legs : [];
  const tokenPath: string[] = [];
  let isContinuous = legs.length > 0;

  for (let index = 0; index < legs.length; index += 1) {
    const leg = legs[index];
    const tokenIn = String(leg.tokenIn ?? '').trim();
    const tokenOut = String(leg.tokenOut ?? '').trim();
    if (!tokenIn || !tokenOut) isContinuous = false;

    if (index === 0 && tokenIn) tokenPath.push(tokenIn);
    if (index > 0) {
      const previous = String(legs[index - 1]?.tokenOut ?? '').trim();
      if (!previous || !tokenIn || previous.toLowerCase() !== tokenIn.toLowerCase()) {
        isContinuous = false;
      }
    }
    if (tokenOut) tokenPath.push(tokenOut);
  }

  const first = String(legs[0]?.tokenIn ?? '').trim();
  const last = String(legs[legs.length - 1]?.tokenOut ?? '').trim();
  const isClosedLoop = Boolean(
    legs.length > 0 &&
    isContinuous &&
    first &&
    last &&
    first.toLowerCase() === last.toLowerCase(),
  );

  let label = 'ROUTE TOPOLOGY UNAVAILABLE';
  if (legs.length === 2) label = isClosedLoop ? 'TWO-LEG CLOSED LOOP' : 'TWO-LEG ROUTE';
  else if (legs.length === 3) label = isClosedLoop ? 'TRIANGULAR · THREE-HOP LOOP' : 'THREE-LEG ROUTE';
  else if (legs.length > 0) label = `${legs.length}-LEG ROUTE`;

  return { legCount: legs.length, label, isClosedLoop, isContinuous, tokenPath };
}
