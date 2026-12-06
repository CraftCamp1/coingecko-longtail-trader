import { describe, expect, it } from 'vitest';
import { computeVolatilityMetrics, normalizeOhlcvList } from './volatility';

describe('volatility', () => {
  it('sorts ascending, deduplicates timestamps, and filters invalid candles', () => {
    const raw = [
      [1_700_007_200, 1.2, 1.3, 1.1, 1.25, 5000],
      [1_700_000_000, 1.0, 1.05, 0.95, 1.0, 1000],
      [1_700_003_600, 1.0, 1.2, 0.98, 1.15, 2500],
      [1_700_003_600, 1.0, 1.22, 0.99, 1.18, 2600],
      [1_700_010_800, 0, 0, 0, 0, 0], // invalid zero close
    ];
    const candles = normalizeOhlcvList(raw);
    expect(candles).toHaveLength(3);
    expect(candles.map((c) => c.timestampSec)).toEqual([
      1_700_000_000, 1_700_003_600, 1_700_007_200,
    ]);
    expect(candles[1].close).toBe(1.18);
  });

  it('computes realized volatility and exact peak-to-trough max drawdown', () => {
    const candles = [
      { timestampSec: 1000, open: 100, high: 100, low: 100, close: 100, volumeUsd: 1000 },
      { timestampSec: 4600, open: 100, high: 120, low: 98, close: 115, volumeUsd: 2000 },
      { timestampSec: 8200, open: 115, high: 116, low: 60, close: 72, volumeUsd: 4000 },
      { timestampSec: 11800, open: 72, high: 90, low: 70, close: 85, volumeUsd: 1500 },
    ];

    const m = computeVolatilityMetrics(candles, '1h');
    expect(m).not.toBeNull();
    // Peak high = 120, subsequent trough low = 60 -> exact 50.0% intrabar max drawdown
    expect(m!.maxDrawdownPct).toBeCloseTo(50.0, 4);
    // Close-to-close peak = 115, trough = 72 -> (115-72)/115 = 37.3913%
    expect(m!.closeToCloseDrawdownPct).toBeCloseTo(37.3913, 3);
    expect(m!.peakTimestampSec).toBe(4600);
    expect(m!.troughTimestampSec).toBe(8200);
    expect(m!.realizedVol24hPct).toBeGreaterThan(m!.barVolatilityPct);
    expect(m!.annualizedVolPct).toBeGreaterThan(m!.realizedVol24hPct);
    expect(m!.periodReturnPct).toBeCloseTo(-15.0, 4);
  });

  it('returns 0 volatility and 0 drawdown for flat series and null for <2 candles', () => {
    const flat = [
      { timestampSec: 1, open: 10, high: 10, low: 10, close: 10, volumeUsd: 100 },
      { timestampSec: 2, open: 10, high: 10, low: 10, close: 10, volumeUsd: 100 },
      { timestampSec: 3, open: 10, high: 10, low: 10, close: 10, volumeUsd: 100 },
    ];
    const m = computeVolatilityMetrics(flat, '4h');
    expect(m!.realizedVol24hPct).toBe(0);
    expect(m!.maxDrawdownPct).toBe(0);
    expect(computeVolatilityMetrics([flat[0]], '1h')).toBeNull();
  });
});
