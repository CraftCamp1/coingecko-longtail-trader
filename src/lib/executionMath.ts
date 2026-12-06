import type { ExecutionAnalysis, ExecutionParams, SlippagePoint } from '../types';

export const STANDARD_TRADE_LADDER_USD = [
  100, 250, 500, 1_000, 2_500, 5_000, 10_000, 25_000, 50_000,
] as const;

export function inferDexDefaults(dexId: string): { feeBps: number; concentration: number } {
  const id = dexId.toLowerCase();
  if (id.includes('meteora')) return { feeBps: 20, concentration: 1.5 };
  if (id.includes('orca') || id.includes('whirlpool')) return { feeBps: 30, concentration: 1.8 };
  if (id.includes('clmm')) return { feeBps: 25, concentration: 1.6 };
  if (id.includes('pumpswap') || id.includes('pump')) return { feeBps: 25, concentration: 1.0 };
  if (id.includes('raydium')) return { feeBps: 25, concentration: 1.0 };
  return { feeBps: 30, concentration: 1.0 };
}

/**
 * Deterministic constant-product AMM (x * y = k) execution model calibrated from live pool TVL.
 * Assumes 50/50 virtual quote reserve R_q = (reserveUsd / 2) * concentrationMultiplier.
 */
export function simulateSlippagePoint(params: ExecutionParams): SlippagePoint {
  const reserveUsd = Math.max(0, params.reserveUsd);
  const spotPriceUsd = Math.max(0, params.spotPriceUsd);
  const tradeSizeUsd = Math.max(1, params.tradeSizeUsd);
  const feeRate = Math.min(0.25, Math.max(0, params.feeBps / 10_000));
  const concentration = Math.min(5, Math.max(0.25, params.concentrationMultiplier));
  const effectiveQuoteReserveUsd = (reserveUsd / 2) * concentration;

  // Micro-spread baseline scales inversely with reserve depth (bounded 2 bps to 120 bps half-spread)
  const depthSpreadBps =
    reserveUsd > 0
      ? Math.min(120, Math.max(2, (5_000 / Math.sqrt(reserveUsd)) * 1.2))
      : 120;
  const halfSpreadRate = depthSpreadBps / 10_000;

  if (effectiveQuoteReserveUsd <= 0) {
    return {
      tradeSizeUsd,
      effectiveQuoteReserveUsd: 0,
      priceImpactPct: 100,
      priceImpactBps: 10_000,
      feeBps: params.feeBps,
      entrySlippagePct: 100,
      entrySlippageBps: 10_000,
      effectivePriceUsd: spotPriceUsd,
      estimatedTokens: 0,
      entryCostUsd: tradeSizeUsd,
      roundTripFeeUsd: tradeSizeUsd * feeRate * 2,
      roundTripImpactUsd: tradeSizeUsd,
      estimatedSpreadUsd: tradeSizeUsd * halfSpreadRate * 2,
      roundTripTotalUsd: tradeSizeUsd,
      roundTripTotalBps: 10_000,
      roundTripTotalPct: 100,
      breakEvenMovePct: 100,
      liquidityToTradeRatio: 0,
      shareOfPoolPct: 100,
      withinBudget: false,
    };
  }

  const netInputUsd = tradeSizeUsd * (1 - feeRate);
  // Constant-product output fraction vs frictionless spot: R_eff / (R_eff + S_net)
  const impactFraction = netInputUsd / (effectiveQuoteReserveUsd + netInputUsd);
  const priceImpactPct = impactFraction * 100;
  const priceImpactBps = impactFraction * 10_000;

  // All-in entry execution efficiency = (1 - f) * R_eff / (R_eff + S * (1 - f))
  const entryEfficiency =
    ((1 - feeRate) * effectiveQuoteReserveUsd) / (effectiveQuoteReserveUsd + netInputUsd);
  const entrySlippageFraction = Math.min(1, Math.max(0, 1 - entryEfficiency));
  const entrySlippagePct = entrySlippageFraction * 100;
  const entrySlippageBps = entrySlippageFraction * 10_000;

  const effectivePriceUsd =
    spotPriceUsd > 0
      ? params.side === 'BUY'
        ? spotPriceUsd / Math.max(1e-9, entryEfficiency)
        : spotPriceUsd * entryEfficiency
      : 0;

  const estimatedTokens =
    spotPriceUsd > 0 ? (tradeSizeUsd * entryEfficiency) / spotPriceUsd : 0;
  const entryCostUsd = tradeSizeUsd * entrySlippageFraction;

  // Adverse-execution round-trip: cross pool fee + AMM impact on entry and exit, plus estimated bid-ask spread
  const entryFeeUsd = tradeSizeUsd * feeRate;
  const entryImpactUsd = Math.max(0, entryCostUsd - entryFeeUsd);
  const positionValueAfterEntryUsd = Math.max(0, tradeSizeUsd - entryCostUsd);

  const exitFeeUsd = positionValueAfterEntryUsd * feeRate;
  const exitNetUsd = Math.max(0, positionValueAfterEntryUsd - exitFeeUsd);
  const exitImpactFraction = exitNetUsd / (effectiveQuoteReserveUsd + exitNetUsd);
  const exitImpactUsd = exitNetUsd * exitImpactFraction;

  const roundTripFeeUsd = entryFeeUsd + exitFeeUsd;
  const roundTripImpactUsd = entryImpactUsd + exitImpactUsd;
  const estimatedSpreadUsd = Math.min(
    tradeSizeUsd * 0.25,
    tradeSizeUsd * halfSpreadRate * 2,
  );

  const roundTripTotalUsd = Math.min(
    tradeSizeUsd,
    roundTripFeeUsd + roundTripImpactUsd + estimatedSpreadUsd,
  );
  const roundTripTotalPct = (roundTripTotalUsd / tradeSizeUsd) * 100;
  const roundTripTotalBps = roundTripTotalPct * 100;

  const retainedFraction = Math.max(1e-6, 1 - roundTripTotalUsd / tradeSizeUsd);
  const breakEvenMovePct = (1 / retainedFraction - 1) * 100;

  const liquidityToTradeRatio = reserveUsd / tradeSizeUsd;
  const shareOfPoolPct = (tradeSizeUsd / reserveUsd) * 100;

  return {
    tradeSizeUsd,
    effectiveQuoteReserveUsd,
    priceImpactPct,
    priceImpactBps,
    feeBps: params.feeBps,
    entrySlippagePct,
    entrySlippageBps,
    effectivePriceUsd,
    estimatedTokens,
    entryCostUsd,
    roundTripFeeUsd,
    roundTripImpactUsd,
    estimatedSpreadUsd,
    roundTripTotalUsd,
    roundTripTotalBps,
    roundTripTotalPct,
    breakEvenMovePct,
    liquidityToTradeRatio,
    shareOfPoolPct,
    withinBudget: entrySlippageBps <= params.slippageBudgetBps,
  };
}

/**
 * Exact closed-form maximum trade size keeping all-in entry slippage <= targetSlippageBps.
 * Derived from 1 - R_eff*(1-f)/(R_eff + S*(1-f)) <= tau  =>  S_max = R_eff * (1/(1-tau) - 1/(1-f)).
 */
export function computeMaxSafeTradeSizeUsd(
  reserveUsd: number,
  feeBps: number,
  concentrationMultiplier: number,
  targetSlippageBps: number,
): number {
  const effectiveReserve = Math.max(0, (reserveUsd / 2) * Math.max(0.25, concentrationMultiplier));
  if (effectiveReserve <= 0) return 0;

  const feeRate = Math.min(0.25, Math.max(0, feeBps / 10_000));
  const targetRate = Math.min(0.95, Math.max(0, targetSlippageBps / 10_000));
  if (targetRate <= feeRate) return 0;

  const maxSize = effectiveReserve * (1 / (1 - targetRate) - 1 / (1 - feeRate));
  return Math.max(0, maxSize);
}

export function analyzePoolExecution(params: ExecutionParams): ExecutionAnalysis {
  const active = simulateSlippagePoint(params);
  const curve = STANDARD_TRADE_LADDER_USD.map((size) =>
    simulateSlippagePoint({ ...params, tradeSizeUsd: size }),
  );
  const maxSafeTradeUsd = computeMaxSafeTradeSizeUsd(
    params.reserveUsd,
    params.feeBps,
    params.concentrationMultiplier,
    params.slippageBudgetBps,
  );
  const estimatedHalfSpreadBps =
    params.reserveUsd > 0
      ? Math.min(120, Math.max(2, (5_000 / Math.sqrt(params.reserveUsd)) * 1.2))
      : 120;

  return {
    active,
    curve,
    maxSafeTradeUsd,
    effectiveQuoteReserveUsd: active.effectiveQuoteReserveUsd,
    estimatedHalfSpreadBps,
  };
}
