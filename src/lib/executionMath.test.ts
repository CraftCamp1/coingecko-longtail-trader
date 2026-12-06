import { describe, expect, it } from 'vitest';
import {
  analyzePoolExecution,
  computeMaxSafeTradeSizeUsd,
  inferDexDefaults,
  simulateSlippagePoint,
  STANDARD_TRADE_LADDER_USD,
} from './executionMath';

describe('executionMath', () => {
  it('models deterministic constant-product slippage across $100 to $50,000 monotonically', () => {
    const analysis = analyzePoolExecution({
      reserveUsd: 200_000,
      spotPriceUsd: 0.05,
      tradeSizeUsd: 5_000,
      side: 'BUY',
      feeBps: 25,
      concentrationMultiplier: 1.0,
      slippageBudgetBps: 200,
    });

    expect(analysis.curve).toHaveLength(STANDARD_TRADE_LADDER_USD.length);
    expect(analysis.curve[0].tradeSizeUsd).toBe(100);
    expect(analysis.curve[analysis.curve.length - 1].tradeSizeUsd).toBe(50_000);

    for (let i = 1; i < analysis.curve.length; i++) {
      expect(analysis.curve[i].priceImpactPct).toBeGreaterThan(
        analysis.curve[i - 1].priceImpactPct,
      );
      expect(analysis.curve[i].roundTripTotalUsd).toBeGreaterThan(
        analysis.curve[i - 1].roundTripTotalUsd,
      );
      expect(analysis.curve[i].liquidityToTradeRatio).toBeLessThan(
        analysis.curve[i - 1].liquidityToTradeRatio,
      );
    }

    // Active $5,000 into $100,000 virtual quote reserve at 25 bps fee
    // netInput = 4987.5 -> impact = 4987.5 / 104987.5 = 4.7505655%
    expect(analysis.active.priceImpactPct).toBeCloseTo(4.7506, 3);
    expect(analysis.active.liquidityToTradeRatio).toBeCloseTo(40, 5);
    expect(analysis.active.effectivePriceUsd).toBeGreaterThan(0.05);
    expect(analysis.active.roundTripTotalUsd).toBeGreaterThan(analysis.active.entryCostUsd);
    expect(analysis.active.breakEvenMovePct).toBeGreaterThan(analysis.active.roundTripTotalPct);
  });

  it('inverts slippage budget analytically to exact max safe trade size', () => {
    const reserveUsd = 200_000; // R_eff = 100,000
    const feeBps = 25;
    const targetBps = 200; // 2.00%

    const maxSize = computeMaxSafeTradeSizeUsd(reserveUsd, feeBps, 1.0, targetBps);
    expect(maxSize).toBeCloseTo(1790.19, 1);

    const check = simulateSlippagePoint({
      reserveUsd,
      spotPriceUsd: 1.0,
      tradeSizeUsd: maxSize,
      side: 'BUY',
      feeBps,
      concentrationMultiplier: 1.0,
      slippageBudgetBps: targetBps,
    });
    expect(check.entrySlippageBps).toBeCloseTo(targetBps, 2);
  });

  it('computes lower effective price for SELL and handles zero reserve safely', () => {
    const sell = simulateSlippagePoint({
      reserveUsd: 100_000,
      spotPriceUsd: 2.0,
      tradeSizeUsd: 1_000,
      side: 'SELL',
      feeBps: 30,
      concentrationMultiplier: 1.0,
      slippageBudgetBps: 300,
    });
    expect(sell.effectivePriceUsd).toBeLessThan(2.0);
    expect(sell.withinBudget).toBe(true);

    const empty = simulateSlippagePoint({
      reserveUsd: 0,
      spotPriceUsd: 1.0,
      tradeSizeUsd: 500,
      side: 'BUY',
      feeBps: 25,
      concentrationMultiplier: 1.0,
      slippageBudgetBps: 200,
    });
    expect(empty.priceImpactPct).toBe(100);
    expect(empty.withinBudget).toBe(false);
    expect(computeMaxSafeTradeSizeUsd(100_000, 50, 1.0, 25)).toBe(0);
  });

  it('infers sensible DEX fee and concentration defaults', () => {
    expect(inferDexDefaults('meteora-dlmm').feeBps).toBe(20);
    expect(inferDexDefaults('orca-whirlpool').concentration).toBeGreaterThan(1);
    expect(inferDexDefaults('pumpswap').concentration).toBe(1);
  });
});
