import type { OhlcvCandle, OhlcvTimeframe, VolatilityMetrics } from '../types';

const PERIODS_PER_DAY: Record<OhlcvTimeframe, number> = {
  '15m': 96,
  '1h': 24,
  '4h': 6,
};

export function normalizeOhlcvList(raw: unknown): OhlcvCandle[] {
  if (!Array.isArray(raw)) return [];
  const candles: OhlcvCandle[] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 6) continue;
    const timestampSec = Number(row[0]);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    const volumeUsd = Number(row[5]);
    if (
      !Number.isFinite(timestampSec) ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      close <= 0 ||
      open <= 0
    ) {
      continue;
    }
    candles.push({
      timestampSec,
      open,
      high: Math.max(high, open, close),
      low: Math.min(low, open, close),
      close,
      volumeUsd: Number.isFinite(volumeUsd) && volumeUsd >= 0 ? volumeUsd : 0,
    });
  }

  candles.sort((a, b) => a.timestampSec - b.timestampSec);
  // Deduplicate identical timestamps (keep last)
  const deduped: OhlcvCandle[] = [];
  for (const c of candles) {
    if (deduped.length > 0 && deduped[deduped.length - 1].timestampSec === c.timestampSec) {
      deduped[deduped.length - 1] = c;
    } else {
      deduped.push(c);
    }
  }
  return deduped;
}

/**
 * Computes realized log-return volatility (24h & annualized) and peak-to-trough max drawdown
 * from ascending OHLCV candles.
 */
export function computeVolatilityMetrics(
  candles: OhlcvCandle[],
  timeframe: OhlcvTimeframe,
): VolatilityMetrics | null {
  if (candles.length < 2) return null;

  const logReturns: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const prev = candles[i - 1].close;
    const curr = candles[i].close;
    if (prev > 0 && curr > 0) {
      logReturns.push(Math.log(curr / prev));
    }
  }

  if (logReturns.length === 0) return null;

  const mean = logReturns.reduce((sum, r) => sum + r, 0) / logReturns.length;
  const denom = Math.max(1, logReturns.length - 1);
  const variance =
    logReturns.reduce((sum, r) => sum + (r - mean) * (r - mean), 0) / denom;
  const barStdDev = Math.sqrt(variance);

  const periodsPerDay = PERIODS_PER_DAY[timeframe];
  const periodsPerYear = periodsPerDay * 365;

  const barVolatilityPct = barStdDev * 100;
  const realizedVol24hPct = barStdDev * Math.sqrt(periodsPerDay) * 100;
  const annualizedVolPct = barStdDev * Math.sqrt(periodsPerYear) * 100;

  // Intrabar peak-to-trough max drawdown (high to subsequent low)
  let runningPeakHigh = candles[0].high;
  let runningPeakTs = candles[0].timestampSec;
  let maxDrawdown = 0;
  let ddPeakPrice = candles[0].high;
  let ddTroughPrice = candles[0].low;
  let ddPeakTs: number | null = candles[0].timestampSec;
  let ddTroughTs: number | null = candles[0].timestampSec;

  // Close-to-close drawdown for comparison
  let runningPeakClose = candles[0].close;
  let closeToCloseDd = 0;

  let highPriceUsd = candles[0].high;
  let lowPriceUsd = candles[0].low;
  let totalVolume = 0;

  for (const c of candles) {
    totalVolume += c.volumeUsd;
    if (c.high > highPriceUsd) highPriceUsd = c.high;
    if (c.low < lowPriceUsd) lowPriceUsd = c.low;

    if (c.high > runningPeakHigh) {
      runningPeakHigh = c.high;
      runningPeakTs = c.timestampSec;
    }
    if (runningPeakHigh > 0) {
      const dd = (runningPeakHigh - c.low) / runningPeakHigh;
      if (dd > maxDrawdown) {
        maxDrawdown = dd;
        ddPeakPrice = runningPeakHigh;
        ddTroughPrice = c.low;
        ddPeakTs = runningPeakTs;
        ddTroughTs = c.timestampSec;
      }
    }

    if (c.close > runningPeakClose) {
      runningPeakClose = c.close;
    }
    if (runningPeakClose > 0) {
      const cdd = (runningPeakClose - c.close) / runningPeakClose;
      if (cdd > closeToCloseDd) {
        closeToCloseDd = cdd;
      }
    }
  }

  const firstOpen = candles[0].open;
  const latestCloseUsd = candles[candles.length - 1].close;
  const periodReturnPct = firstOpen > 0 ? ((latestCloseUsd - firstOpen) / firstOpen) * 100 : 0;

  return {
    timeframe,
    candleCount: candles.length,
    barVolatilityPct,
    realizedVol24hPct,
    annualizedVolPct,
    maxDrawdownPct: maxDrawdown * 100,
    closeToCloseDrawdownPct: closeToCloseDd * 100,
    peakPriceUsd: ddPeakPrice,
    troughPriceUsd: ddTroughPrice,
    peakTimestampSec: ddPeakTs,
    troughTimestampSec: ddTroughTs,
    latestCloseUsd,
    periodReturnPct,
    highPriceUsd,
    lowPriceUsd,
    avgBarVolumeUsd: totalVolume / candles.length,
  };
}
