import type { ExecutionAnalysis } from '../types';
import { formatBps, formatPct, formatUsdCompact, formatUsdExact } from '../lib/format';

interface Props {
  analysis: ExecutionAnalysis;
  activeTradeSizeUsd: number;
  slippageBudgetBps: number;
  onSelectTradeSize: (sizeUsd: number) => void;
}

const CHART_W = 540;
const CHART_H = 220;
const PAD = { top: 18, right: 20, bottom: 32, left: 48 };

export function SlippageCurveChart({
  analysis,
  activeTradeSizeUsd,
  slippageBudgetBps,
  onSelectTradeSize,
}: Props) {
  const { curve } = analysis;
  const innerW = CHART_W - PAD.left - PAD.right;
  const innerH = CHART_H - PAD.top - PAD.bottom;

  const maxY = Math.max(
    5,
    (slippageBudgetBps / 100) * 1.4,
    ...curve.map((p) => p.roundTripTotalPct),
  );
  const cappedMaxY = Math.min(100, Math.ceil(maxY / 5) * 5);

  const xForIndex = (idx: number) =>
    PAD.left + (curve.length > 1 ? (idx / (curve.length - 1)) * innerW : 0);
  const yForPct = (pct: number) =>
    PAD.top + innerH - (Math.min(cappedMaxY, Math.max(0, pct)) / cappedMaxY) * innerH;

  const impactPath = curve
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${xForIndex(idx).toFixed(1)} ${yForPct(pt.priceImpactPct).toFixed(1)}`)
    .join(' ');

  const roundTripPath = curve
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${xForIndex(idx).toFixed(1)} ${yForPct(pt.roundTripTotalPct).toFixed(1)}`)
    .join(' ');

  const budgetPct = slippageBudgetBps / 100;
  const budgetY = yForPct(budgetPct);
  const showBudgetLine = budgetPct <= cappedMaxY;

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => cappedMaxY * frac);

  return (
    <section className="panel" aria-label="AMM slippage and round-trip curve">
      <div className="panel-head">
        <div>
          <h2 className="panel-title">AMM Slippage &amp; Round-Trip Curve</h2>
          <p className="panel-sub">
            Constant-product x·y=k impact across $100–$50K · R_eff{' '}
            <span className="mono">{formatUsdCompact(analysis.effectiveQuoteReserveUsd)}</span>
          </p>
        </div>
        <div className="chart-legend">
          <span className="legend-item">
            <span className="dot dot-cyan" /> Entry Impact %
          </span>
          <span className="legend-item">
            <span className="dot dot-violet" /> Round-Trip %
          </span>
          <span className="legend-item">
            <span className="dot dot-amber" /> Budget ({formatPct(budgetPct, 1)})
          </span>
        </div>
      </div>

      <div className="svg-wrap">
        <svg
          viewBox={`0 0 ${CHART_W} ${CHART_H}`}
          className="desk-svg"
          role="img"
          aria-label="Slippage curve across trade sizes from $100 to $50,000"
        >
          {yTicks.map((val, idx) => {
            const y = yForPct(val);
            return (
              <g key={idx}>
                <line
                  x1={PAD.left}
                  y1={y}
                  x2={CHART_W - PAD.right}
                  y2={y}
                  className="grid-line"
                />
                <text x={PAD.left - 8} y={y + 4} textAnchor="end" className="axis-label">
                  {val.toFixed(0)}%
                </text>
              </g>
            );
          })}

          {showBudgetLine && (
            <g>
              <line
                x1={PAD.left}
                y1={budgetY}
                x2={CHART_W - PAD.right}
                y2={budgetY}
                className="budget-line"
              />
              <text
                x={CHART_W - PAD.right - 4}
                y={Math.max(PAD.top + 10, budgetY - 5)}
                textAnchor="end"
                className="budget-label"
              >
                Budget {formatPct(budgetPct, 1)}
              </text>
            </g>
          )}

          <path d={roundTripPath} className="curve-roundtrip" />
          <path d={impactPath} className="curve-impact" />

          {curve.map((pt, idx) => {
            const x = xForIndex(idx);
            const yImp = yForPct(pt.priceImpactPct);
            const yRt = yForPct(pt.roundTripTotalPct);
            const isSelected = pt.tradeSizeUsd === activeTradeSizeUsd;
            return (
              <g
                key={pt.tradeSizeUsd}
                className="curve-hit"
                onClick={() => onSelectTradeSize(pt.tradeSizeUsd)}
              >
                <title>
                  {`${formatUsdCompact(pt.tradeSizeUsd)}: Entry impact ${formatPct(pt.priceImpactPct)} | Round-trip ${formatUsdExact(pt.roundTripTotalUsd)} (${formatPct(pt.roundTripTotalPct)})`}
                </title>
                <circle
                  cx={x}
                  cy={yRt}
                  r={isSelected ? 5 : 3}
                  className={isSelected ? 'pt-violet active' : 'pt-violet'}
                />
                <circle
                  cx={x}
                  cy={yImp}
                  r={isSelected ? 5.5 : 3.5}
                  className={isSelected ? 'pt-cyan active' : 'pt-cyan'}
                />
                <text x={x} y={CHART_H - 10} textAnchor="middle" className="axis-label">
                  {pt.tradeSizeUsd >= 1000 ? `$${pt.tradeSizeUsd / 1000}K` : `$${pt.tradeSizeUsd}`}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <div className="table-scroll">
        <table className="ladder-table">
          <thead>
            <tr>
              <th>Size</th>
              <th>Impact</th>
              <th>Entry Slip</th>
              <th>Round-Trip</th>
              <th>Break-Even</th>
              <th>L/T</th>
            </tr>
          </thead>
          <tbody>
            {curve.map((pt) => {
              const isSelected = pt.tradeSizeUsd === activeTradeSizeUsd;
              return (
                <tr
                  key={pt.tradeSizeUsd}
                  className={isSelected ? 'row-active' : undefined}
                  onClick={() => onSelectTradeSize(pt.tradeSizeUsd)}
                >
                  <td className="mono">
                    {pt.tradeSizeUsd >= 1000 ? `$${pt.tradeSizeUsd / 1000}K` : `$${pt.tradeSizeUsd}`}
                  </td>
                  <td className="mono">{formatPct(pt.priceImpactPct)}</td>
                  <td className={`mono ${pt.withinBudget ? 'text-pass' : 'text-block'}`}>
                    {formatBps(pt.entrySlippageBps)}
                  </td>
                  <td className="mono">
                    {formatUsdCompact(pt.roundTripTotalUsd)}{' '}
                    <span className="muted">({formatPct(pt.roundTripTotalPct, 1)})</span>
                  </td>
                  <td className="mono">{formatPct(pt.breakEvenMovePct, 1, true)}</td>
                  <td className="mono">{pt.liquidityToTradeRatio.toFixed(1)}x</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
