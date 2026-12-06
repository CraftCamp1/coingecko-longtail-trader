import type {
  ExecutionAnalysis,
  ExecutionTicket,
  PoolRecord,
  RiskGateResult,
  SolanaMintAudit,
  TradeSide,
  VolatilityMetrics,
} from '../types';

export function buildExecutionTicket(input: {
  pool: PoolRecord;
  side: TradeSide;
  tradeSizeUsd: number;
  feeBps: number;
  concentrationMultiplier: number;
  slippageBudgetBps: number;
  execution: ExecutionAnalysis;
  volatility: VolatilityMetrics | null;
  mintAudit: SolanaMintAudit | null;
  riskGate: RiskGateResult;
  now?: Date;
}): ExecutionTicket {
  const now = input.now ?? new Date();
  const stamp = now.toISOString();
  const shortPool = input.pool.poolAddress.slice(0, 6).toUpperCase();
  const ticketId = `LTD-${shortPool}-${now.getTime().toString(36).toUpperCase()}`;

  return {
    ticketId,
    generatedAtUtc: stamp,
    venue: input.pool.dexName,
    poolAddress: input.pool.poolAddress,
    pair: `${input.pool.baseSymbol}/${input.pool.quoteSymbol}`,
    baseMint: input.pool.baseMint,
    quoteSymbol: input.pool.quoteSymbol,
    side: input.side,
    tradeSizeUsd: input.tradeSizeUsd,
    feeBps: input.feeBps,
    concentrationMultiplier: input.concentrationMultiplier,
    slippageBudgetBps: input.slippageBudgetBps,
    execution: {
      spotPriceUsd: input.pool.priceUsd,
      effectivePriceUsd: input.execution.active.effectivePriceUsd,
      priceImpactPct: Number(input.execution.active.priceImpactPct.toFixed(4)),
      entrySlippageBps: Number(input.execution.active.entrySlippageBps.toFixed(2)),
      roundTripTotalUsd: Number(input.execution.active.roundTripTotalUsd.toFixed(2)),
      roundTripTotalBps: Number(input.execution.active.roundTripTotalBps.toFixed(2)),
      breakEvenMovePct: Number(input.execution.active.breakEvenMovePct.toFixed(4)),
      maxSafeTradeUsd: Number(input.execution.maxSafeTradeUsd.toFixed(2)),
      liquidityToTradeRatio: Number(input.execution.active.liquidityToTradeRatio.toFixed(2)),
    },
    volatility: input.volatility
      ? {
          timeframe: input.volatility.timeframe,
          candleCount: input.volatility.candleCount,
          realizedVol24hPct: Number(input.volatility.realizedVol24hPct.toFixed(2)),
          annualizedVolPct: Number(input.volatility.annualizedVolPct.toFixed(2)),
          maxDrawdownPct: Number(input.volatility.maxDrawdownPct.toFixed(2)),
        }
      : null,
    riskGate: {
      verdict: input.riskGate.verdict,
      compositeRiskScore: input.riskGate.compositeRiskScore,
      washAnomalyScore: input.riskGate.washMetrics.anomalyScore,
      turnover24h: Number(input.riskGate.washMetrics.turnover24h.toFixed(2)),
      mintAuthority: input.mintAudit?.mintAuthority ?? null,
      freezeAuthority: input.mintAudit?.freezeAuthority ?? null,
      top10WhalePct:
        input.riskGate.top10WhalePct !== null
          ? Number(input.riskGate.top10WhalePct.toFixed(2))
          : null,
      whaleSource: input.riskGate.whaleSource,
      checks: input.riskGate.checks,
    },
    slippageLadder: input.execution.curve.map((pt) => ({
      tradeSizeUsd: pt.tradeSizeUsd,
      priceImpactPct: Number(pt.priceImpactPct.toFixed(4)),
      entrySlippageBps: Number(pt.entrySlippageBps.toFixed(2)),
      roundTripTotalUsd: Number(pt.roundTripTotalUsd.toFixed(2)),
      roundTripTotalBps: Number(pt.roundTripTotalBps.toFixed(2)),
    })),
  };
}

export function serializeTicketJson(ticket: ExecutionTicket): string {
  return JSON.stringify(ticket, null, 2);
}

function csvCell(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function serializeTicketCsv(ticket: ExecutionTicket): string {
  const headers = [
    'ticket_id',
    'generated_at_utc',
    'venue',
    'pair',
    'pool_address',
    'base_mint',
    'side',
    'trade_size_usd',
    'fee_bps',
    'concentration_x',
    'slippage_budget_bps',
    'spot_price_usd',
    'effective_price_usd',
    'price_impact_pct',
    'entry_slippage_bps',
    'round_trip_cost_usd',
    'round_trip_cost_bps',
    'break_even_move_pct',
    'max_safe_trade_usd',
    'liquidity_to_trade_ratio',
    'realized_vol_24h_pct',
    'max_drawdown_pct',
    'wash_anomaly_score',
    'top10_whale_pct',
    'mint_authority',
    'freeze_authority',
    'risk_gate_verdict',
    'composite_risk_score',
  ];

  const row = [
    ticket.ticketId,
    ticket.generatedAtUtc,
    ticket.venue,
    ticket.pair,
    ticket.poolAddress,
    ticket.baseMint,
    ticket.side,
    ticket.tradeSizeUsd,
    ticket.feeBps,
    ticket.concentrationMultiplier,
    ticket.slippageBudgetBps,
    ticket.execution.spotPriceUsd,
    ticket.execution.effectivePriceUsd,
    ticket.execution.priceImpactPct,
    ticket.execution.entrySlippageBps,
    ticket.execution.roundTripTotalUsd,
    ticket.execution.roundTripTotalBps,
    ticket.execution.breakEvenMovePct,
    ticket.execution.maxSafeTradeUsd,
    ticket.execution.liquidityToTradeRatio,
    ticket.volatility?.realizedVol24hPct ?? '',
    ticket.volatility?.maxDrawdownPct ?? '',
    ticket.riskGate.washAnomalyScore,
    ticket.riskGate.top10WhalePct ?? '',
    ticket.riskGate.mintAuthority ?? 'revoked',
    ticket.riskGate.freezeAuthority ?? 'revoked',
    ticket.riskGate.verdict,
    ticket.riskGate.compositeRiskScore,
  ];

  return `${headers.join(',')}\n${row.map(csvCell).join(',')}\n`;
}

export function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
