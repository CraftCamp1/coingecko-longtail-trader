import type {
  ExecutionAnalysis,
  PoolRecord,
  RiskGateResult,
  SolanaMintAudit,
} from '../types';
import { formatBps, formatPct, formatUsdCompact, formatUsdExact, shortenAddress } from '../lib/format';

interface Props {
  pool: PoolRecord;
  execution: ExecutionAnalysis;
  riskGate: RiskGateResult;
  mintAudit: SolanaMintAudit | null;
  auditLoading: boolean;
}

export function RiskGatePanel({
  pool,
  execution,
  riskGate,
  mintAudit,
  auditLoading,
}: Props) {
  const { active } = execution;
  const totalRt = Math.max(0.0001, active.roundTripTotalUsd);
  const feePctOfRt = (active.roundTripFeeUsd / totalRt) * 100;
  const impactPctOfRt = (active.roundTripImpactUsd / totalRt) * 100;
  const spreadPctOfRt = Math.max(0, 100 - feePctOfRt - impactPctOfRt);

  const wash = riskGate.washMetrics;
  const buyPct = wash.buyRatioPct ?? 50;
  const sellPct = 100 - buyPct;

  return (
    <div className="two-col-grid">
      <section className="panel" aria-label="On-chain and liquidity risk gate">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Pre-Trade Risk Gate</h2>
            <p className="panel-sub">
              Composite score <span className="mono">{riskGate.compositeRiskScore}/100</span>
              {auditLoading ? ' · Auditing Solana RPC…' : ''}
            </p>
          </div>
          <span className={`verdict-pill verdict-${riskGate.verdict.toLowerCase()}`}>
            {riskGate.verdict}
          </span>
        </div>

        <p className="gate-summary">{riskGate.summary}</p>

        <ul className="check-list">
          {riskGate.checks.map((chk) => (
            <li key={chk.id} className="check-row">
              <div className="check-top">
                <div className="check-title-wrap">
                  <span className={`status-tag status-${chk.status.toLowerCase()}`}>
                    {chk.status}
                  </span>
                  <span className="check-label">{chk.label}</span>
                </div>
                <span className="source-chip">{chk.source}</span>
              </div>
              <div className="check-meta">
                <span className="mono">{chk.value}</span>
                <span className="muted">Target: {chk.threshold}</span>
              </div>
              <p className="check-detail">{chk.detail}</p>
            </li>
          ))}
        </ul>

        {mintAudit && mintAudit.topHolders.length > 0 && (
          <div className="holders-box">
            <div className="holders-head">
              <span>Live RPC Top Holders (`getTokenLargestAccounts`)</span>
              <span className="mono">Top-1: {formatPct(mintAudit.rpcTop1Pct, 1)}</span>
            </div>
            <div className="holders-chips">
              {mintAudit.topHolders.slice(0, 5).map((h) => (
                <span key={h.address} className="holder-chip mono">
                  {shortenAddress(h.address, 4, 3)} · {h.pctOfSupply.toFixed(1)}%
                </span>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="panel" aria-label="Round-trip cost and wash-trade microstructure">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Round-Trip Drag &amp; Pool Microstructure</h2>
            <p className="panel-sub">
              Entry + Exit execution cost decomposition &amp; 24h order-flow health
            </p>
          </div>
          <span className="mono badge-neutral">{formatBps(active.roundTripTotalBps)}</span>
        </div>

        <div className="cost-bar" aria-label="Round-trip cost breakdown bar">
          <div
            className="seg-fee"
            style={{ width: `${feePctOfRt.toFixed(1)}%` }}
            title={`Pool fees: ${formatUsdExact(active.roundTripFeeUsd)}`}
          />
          <div
            className="seg-impact"
            style={{ width: `${impactPctOfRt.toFixed(1)}%` }}
            title={`AMM impact: ${formatUsdExact(active.roundTripImpactUsd)}`}
          />
          <div
            className="seg-spread"
            style={{ width: `${spreadPctOfRt.toFixed(1)}%` }}
            title={`Est. spread: ${formatUsdExact(active.estimatedSpreadUsd)}`}
          />
        </div>

        <div className="cost-rows">
          <div className="cost-row">
            <span>
              <span className="dot dot-cyan" /> Pool Fees (2× {active.feeBps} bps)
            </span>
            <span className="mono">{formatUsdExact(active.roundTripFeeUsd)}</span>
          </div>
          <div className="cost-row">
            <span>
              <span className="dot dot-violet" /> AMM Price Impact (Entry + Exit)
            </span>
            <span className="mono">{formatUsdExact(active.roundTripImpactUsd)}</span>
          </div>
          <div className="cost-row">
            <span>
              <span className="dot dot-amber" /> Est. Depth Spread ({formatBps(execution.estimatedHalfSpreadBps * 2)})
            </span>
            <span className="mono">{formatUsdExact(active.estimatedSpreadUsd)}</span>
          </div>
          <div className="cost-row total">
            <span>Total Round-Trip Drag</span>
            <span className="mono">
              {formatUsdExact(active.roundTripTotalUsd)} ({formatPct(active.roundTripTotalPct)})
            </span>
          </div>
          <div className="cost-row">
            <span>Break-Even Price Move Required</span>
            <span className="mono text-warn">{formatPct(active.breakEvenMovePct, 2, true)}</span>
          </div>
        </div>

        <div className="micro-divider" />

        <div className="micro-grid">
          <div className="mini-stat">
            <span className="mini-label">Liquidity / Trade (L/T)</span>
            <span className="mini-val mono">{active.liquidityToTradeRatio.toFixed(1)}x</span>
          </div>
          <div className="mini-stat">
            <span className="mini-label">Order Share of Pool</span>
            <span className="mini-val mono">{formatPct(active.shareOfPoolPct, 2)}</span>
          </div>
          <div className="mini-stat">
            <span className="mini-label">24h Vol / TVL Turnover</span>
            <span className="mini-val mono">{wash.turnover24h.toFixed(2)}x</span>
          </div>
          <div className="mini-stat">
            <span className="mini-label">Wash-Trade Score</span>
            <span
              className={`mini-val mono ${
                wash.anomalyScore >= 70
                  ? 'text-block'
                  : wash.anomalyScore >= 35
                    ? 'text-warn'
                    : 'text-pass'
              }`}
            >
              {wash.anomalyScore}/100
            </span>
          </div>
        </div>

        <div className="flow-block">
          <div className="flow-head">
            <span>24h Buy / Sell Flow ({wash.totalTxns24h.toLocaleString()} txns)</span>
            <span className="mono">
              {pool.buys24h}B / {pool.sells24h}S
            </span>
          </div>
          <div className="flow-bar">
            <div className="flow-buy" style={{ width: `${buyPct.toFixed(1)}%` }} />
            <div className="flow-sell" style={{ width: `${sellPct.toFixed(1)}%` }} />
          </div>
          <div className="flow-foot mono">
            <span className="text-pass">{buyPct.toFixed(0)}% Buys</span>
            <span className="muted">
              Avg Tx: {formatUsdCompact(wash.avgTradeSizeUsd)}
            </span>
            <span className="text-block">{sellPct.toFixed(0)}% Sells</span>
          </div>
        </div>
      </section>
    </div>
  );
}
