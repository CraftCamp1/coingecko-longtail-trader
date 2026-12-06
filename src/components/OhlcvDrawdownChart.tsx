import type { OhlcvCandle, OhlcvTimeframe, VolatilityMetrics } from '../types';
import { formatPct, formatTokenPrice, formatUsdCompact } from '../lib/format';

interface Props {
  candles: OhlcvCandle[];
  volatility: VolatilityMetrics | null;
  timeframe: OhlcvTimeframe;
  loading: boolean;
  error: string | null;
  onChangeTimeframe: (tf: OhlcvTimeframe) => void;
}

const W = 540;
const H = 220;
const PAD = { top: 16, right: 16, bottom: 26, left: 60 };
const VOL_H = 38;

export function OhlcvDrawdownChart({
  candles,
  volatility,
  timeframe,
  loading,
  error,
  onChangeTimeframe,
}: Props) {
  const innerW = W - PAD.left - PAD.right;
  const priceH = H - PAD.top - PAD.bottom - VOL_H - 8;

  const minPrice = candles.length > 0 ? Math.min(...candles.map((c) => c.low)) : 0;
  const maxPrice = candles.length > 0 ? Math.max(...candles.map((c) => c.high)) : 1;
  const range = Math.max(1e-12, maxPrice - minPrice);
  const maxVol = candles.length > 0 ? Math.max(1, ...candles.map((c) => c.volumeUsd)) : 1;

  const stepX = candles.length > 1 ? innerW / (candles.length - 1) : innerW;
  const xAt = (idx: number) => PAD.left + idx * stepX;
  const yPrice = (price: number) =>
    PAD.top + priceH - ((price - minPrice) / range) * priceH;

  const volTop = PAD.top + priceH + 8;

  const peakIdx =
    volatility?.peakTimestampSec !== null && volatility?.peakTimestampSec !== undefined
      ? candles.findIndex((c) => c.timestampSec === volatility.peakTimestampSec)
      : -1;
  const troughIdx =
    volatility?.troughTimestampSec !== null && volatility?.troughTimestampSec !== undefined
      ? candles.findIndex((c) => c.timestampSec === volatility.troughTimestampSec)
      : -1;

  const closeLine = candles
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${xAt(idx).toFixed(1)} ${yPrice(c.close).toFixed(1)}`)
    .join(' ');

  return (
    <section className="panel" aria-label="OHLCV volatility and max drawdown">
      <div className="panel-head">
        <div>
          <h2 className="panel-title">OHLCV Volatility &amp; Max Drawdown</h2>
          <p className="panel-sub">
            Live CoinGecko Solana pool candles · log-return σ &amp; peak-to-trough DD
          </p>
        </div>
        <div className="tf-group" role="group" aria-label="OHLCV timeframe">
          {(['15m', '1h', '4h'] as OhlcvTimeframe[]).map((tf) => (
            <button
              key={tf}
              type="button"
              className={`tf-btn ${timeframe === tf ? 'active' : ''}`}
              onClick={() => onChangeTimeframe(tf)}
            >
              {tf}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="chart-state">Loading live {timeframe} OHLCV candles from CoinGecko…</div>
      ) : error ? (
        <div className="chart-state error">{error}</div>
      ) : candles.length < 2 ? (
        <div className="chart-state">Insufficient OHLCV history for this pool.</div>
      ) : (
        <>
          <div className="svg-wrap">
            <svg
              viewBox={`0 0 ${W} ${H}`}
              className="desk-svg"
              role="img"
              aria-label={`OHLCV chart for ${timeframe} timeframe`}
            >
              {[0, 0.5, 1].map((frac, idx) => {
                const p = minPrice + range * frac;
                const y = yPrice(p);
                return (
                  <g key={idx}>
                    <line
                      x1={PAD.left}
                      y1={y}
                      x2={W - PAD.right}
                      y2={y}
                      className="grid-line"
                    />
                    <text x={PAD.left - 6} y={y + 4} textAnchor="end" className="axis-label">
                      {formatTokenPrice(p)}
                    </text>
                  </g>
                );
              })}

              {peakIdx >= 0 && troughIdx > peakIdx && (
                <rect
                  x={xAt(peakIdx)}
                  y={PAD.top}
                  width={Math.max(4, xAt(troughIdx) - xAt(peakIdx))}
                  height={priceH}
                  className="dd-zone"
                />
              )}

              {candles.map((c, idx) => {
                const x = xAt(idx);
                const isUp = c.close >= c.open;
                const bodyTop = yPrice(Math.max(c.open, c.close));
                const bodyBot = yPrice(Math.min(c.open, c.close));
                const barW = Math.max(2, Math.min(8, stepX * 0.58));
                const vH = (c.volumeUsd / maxVol) * VOL_H;
                return (
                  <g key={c.timestampSec}>
                    <line
                      x1={x}
                      y1={yPrice(c.high)}
                      x2={x}
                      y2={yPrice(c.low)}
                      className={isUp ? 'wick-up' : 'wick-down'}
                    />
                    <rect
                      x={x - barW / 2}
                      y={bodyTop}
                      width={barW}
                      height={Math.max(1.5, bodyBot - bodyTop)}
                      className={isUp ? 'candle-up' : 'candle-down'}
                    />
                    <rect
                      x={x - barW / 2}
                      y={volTop + VOL_H - vH}
                      width={barW}
                      height={Math.max(1, vH)}
                      className={isUp ? 'vol-up' : 'vol-down'}
                    />
                  </g>
                );
              })}

              <path d={closeLine} className="close-trace" />

              <text x={PAD.left} y={H - 6} className="axis-label">
                {candles.length} × {timeframe} bars
              </text>
              <text x={W - PAD.right} y={H - 6} textAnchor="end" className="axis-label">
                Peak→Trough DD shaded
              </text>
            </svg>
          </div>

          {volatility && (
            <div className="vol-metrics-grid">
              <div className="mini-stat">
                <span className="mini-label">24h Realized Vol</span>
                <span className="mini-val mono">{formatPct(volatility.realizedVol24hPct, 1)}</span>
              </div>
              <div className="mini-stat">
                <span className="mini-label">Annualized σ</span>
                <span className="mini-val mono">{formatPct(volatility.annualizedVolPct, 0)}</span>
              </div>
              <div className="mini-stat">
                <span className="mini-label">Max Drawdown</span>
                <span className="mini-val mono text-block">
                  -{formatPct(volatility.maxDrawdownPct, 1)}
                </span>
              </div>
              <div className="mini-stat">
                <span className="mini-label">Period Return</span>
                <span
                  className={`mini-val mono ${volatility.periodReturnPct >= 0 ? 'text-pass' : 'text-block'}`}
                >
                  {formatPct(volatility.periodReturnPct, 1, true)}
                </span>
              </div>
              <div className="mini-stat">
                <span className="mini-label">Bar High / Low</span>
                <span className="mini-val mini-val-sm mono">
                  {formatTokenPrice(volatility.highPriceUsd)}
                  <br />
                  <span className="muted">{formatTokenPrice(volatility.lowPriceUsd)}</span>
                </span>
              </div>
              <div className="mini-stat">
                <span className="mini-label">Avg Bar Vol</span>
                <span className="mini-val mono">{formatUsdCompact(volatility.avgBarVolumeUsd)}</span>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
