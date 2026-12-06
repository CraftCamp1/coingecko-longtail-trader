import type {
  CheckStatus,
  ExecutionAnalysis,
  PoolRecord,
  RiskGateCheck,
  RiskGateResult,
  RiskGateVerdict,
  SolanaMintAudit,
  TokenInfoAudit,
  VolatilityMetrics,
  WashTradeMetrics,
} from '../types';

export function computeWashTradeMetrics(pool: PoolRecord): WashTradeMetrics {
  const turnover24h = pool.reserveUsd > 0 ? pool.volume24hUsd / pool.reserveUsd : 0;
  const totalTxns24h = Math.max(0, pool.buys24h + pool.sells24h);
  const buyRatioPct = totalTxns24h > 0 ? (pool.buys24h / totalTxns24h) * 100 : null;
  const avgTradeSizeUsd = totalTxns24h > 0 ? pool.volume24hUsd / totalTxns24h : null;

  let score = 0;
  const flags: string[] = [];

  if (turnover24h >= 60) {
    score += 75;
    flags.push(`Extreme 24h Vol/TVL (${turnover24h.toFixed(1)}x) indicates synthetic churn`);
  } else if (turnover24h >= 30) {
    score += 55;
    flags.push(`High 24h Vol/TVL (${turnover24h.toFixed(1)}x) exceeds organic DEX turnover`);
  } else if (turnover24h >= 12) {
    score += 28;
    flags.push(`Elevated turnover (${turnover24h.toFixed(1)}x TVL)`);
  } else if (pool.volume24hUsd < 1_000 || turnover24h < 0.03) {
    score += 35;
    flags.push('Stale/thin 24h volume (<$1K or <0.03x TVL)');
  }

  // Unique participants vs total tx count (if available) detects tight bot loops
  const uniqueWallets = pool.buyers24h + pool.sellers24h;
  if (totalTxns24h >= 100 && uniqueWallets > 0) {
    const txPerWallet = totalTxns24h / uniqueWallets;
    if (txPerWallet >= 15) {
      score += 25;
      flags.push(`High repeat wallet churn (${txPerWallet.toFixed(1)} tx/wallet)`);
    } else if (txPerWallet >= 7) {
      score += 12;
      flags.push(`Elevated repeat wallet activity (${txPerWallet.toFixed(1)} tx/wallet)`);
    }
  }

  // Extreme one-sided flow can signal sell-tax / freeze / honeypot behavior
  if (buyRatioPct !== null && totalTxns24h >= 25) {
    if (buyRatioPct >= 92) {
      score += 25;
      flags.push(`One-sided buy flow (${buyRatioPct.toFixed(0)}% buys) — verify sellability`);
    } else if (buyRatioPct <= 10) {
      score += 20;
      flags.push(`Heavy sell cascade (${(100 - buyRatioPct).toFixed(0)}% sells)`);
    }
  }

  const boundedScore = Math.min(100, Math.max(0, Math.round(score)));

  let classification: WashTradeMetrics['classification'] = 'NORMAL';
  if (pool.volume24hUsd < 1_000 || turnover24h < 0.03) {
    classification = 'LOW_ACTIVITY';
  } else if (boundedScore >= 65) {
    classification = 'WASH_RISK';
  } else if (boundedScore >= 35) {
    classification = 'ELEVATED_CHURN';
  }

  return {
    turnover24h,
    buyRatioPct,
    totalTxns24h,
    avgTradeSizeUsd,
    anomalyScore: boundedScore,
    classification,
    flags,
  };
}

function resolveVerdict(checks: RiskGateCheck[]): RiskGateVerdict {
  if (checks.some((c) => c.status === 'BLOCK')) return 'BLOCK';
  if (checks.some((c) => c.status === 'CAUTION')) return 'CAUTION';
  return 'PASS';
}

function statusPenalty(status: CheckStatus, weight: number): number {
  if (status === 'BLOCK') return weight;
  if (status === 'CAUTION') return Math.round(weight * 0.55);
  if (status === 'UNKNOWN') return Math.round(weight * 0.25);
  return 0;
}

export function evaluateRiskGate(input: {
  pool: PoolRecord;
  execution: ExecutionAnalysis;
  volatility: VolatilityMetrics | null;
  mintAudit: SolanaMintAudit | null;
  tokenInfo: TokenInfoAudit | null;
}): RiskGateResult {
  const { pool, execution, volatility, mintAudit, tokenInfo } = input;
  const washMetrics = computeWashTradeMetrics(pool);
  const checks: RiskGateCheck[] = [];

  // 1. SPL Mint Authority
  if (mintAudit && mintAudit.accountSource === 'solana-rpc') {
    const activeMintAuth = mintAudit.mintAuthority !== null;
    checks.push({
      id: 'mint_authority',
      label: 'SPL Mint Authority',
      status: activeMintAuth ? 'BLOCK' : 'PASS',
      value: activeMintAuth ? `Active (${mintAudit.mintAuthority!.slice(0, 6)}...)` : 'Revoked (null)',
      threshold: 'Must be revoked',
      source: 'Solana RPC',
      detail: activeMintAuth
        ? 'Issuer can mint unlimited supply and dilute pool reserves.'
        : 'Fixed supply verified directly on Solana mainnet RPC.',
    });
  } else if (tokenInfo && tokenInfo.isMintableFlag !== null) {
    checks.push({
      id: 'mint_authority',
      label: 'SPL Mint Authority',
      status: tokenInfo.isMintableFlag ? 'BLOCK' : 'PASS',
      value: tokenInfo.isMintableFlag ? 'Mintable' : 'Fixed',
      threshold: 'Must be revoked',
      source: 'CoinGecko API',
      detail: tokenInfo.isMintableFlag
        ? 'Token metadata flags minting capability.'
        : 'Reported fixed supply via CoinGecko token info.',
    });
  } else {
    checks.push({
      id: 'mint_authority',
      label: 'SPL Mint Authority',
      status: 'UNKNOWN',
      value: 'Pending / RPC unavailable',
      threshold: 'Must be revoked',
      source: 'Unavailable',
      detail: mintAudit?.accountError ?? 'Waiting for live Solana RPC getAccountInfo response.',
    });
  }

  // 2. SPL Freeze Authority
  if (mintAudit && mintAudit.accountSource === 'solana-rpc') {
    const activeFreeze = mintAudit.freezeAuthority !== null;
    checks.push({
      id: 'freeze_authority',
      label: 'SPL Freeze Authority',
      status: activeFreeze ? 'BLOCK' : 'PASS',
      value: activeFreeze ? `Active (${mintAudit.freezeAuthority!.slice(0, 6)}...)` : 'Revoked (null)',
      threshold: 'Must be revoked',
      source: 'Solana RPC',
      detail: activeFreeze
        ? 'Freeze authority can lock holder token accounts and prevent exit.'
        : 'No freeze authority verified via Solana mainnet RPC.',
    });
  } else if (tokenInfo && tokenInfo.isFreezableFlag !== null) {
    checks.push({
      id: 'freeze_authority',
      label: 'SPL Freeze Authority',
      status: tokenInfo.isFreezableFlag ? 'BLOCK' : 'PASS',
      value: tokenInfo.isFreezableFlag ? 'Freezable' : 'Not Freezable',
      threshold: 'Must be revoked',
      source: 'CoinGecko API',
      detail: tokenInfo.isFreezableFlag
        ? 'Token metadata indicates freeze authority.'
        : 'Reported non-freezable via CoinGecko token info.',
    });
  } else {
    checks.push({
      id: 'freeze_authority',
      label: 'SPL Freeze Authority',
      status: 'UNKNOWN',
      value: 'Pending / RPC unavailable',
      threshold: 'Must be revoked',
      source: 'Unavailable',
      detail: mintAudit?.accountError ?? 'Waiting for live Solana RPC getAccountInfo response.',
    });
  }

  // 3. Top-10 Whale Concentration (Solana RPC primary, CoinGecko /tokens/{mint}/info fallback)
  let top10WhalePct: number | null = null;
  let whaleSource: RiskGateResult['whaleSource'] = 'Unavailable';

  if (mintAudit && mintAudit.rpcTop10Pct !== null) {
    top10WhalePct = mintAudit.rpcTop10Pct;
    whaleSource = 'Solana RPC';
  } else if (tokenInfo && tokenInfo.top10HolderPct !== null) {
    top10WhalePct = tokenInfo.top10HolderPct;
    whaleSource = 'CoinGecko API';
  }

  if (top10WhalePct !== null) {
    const whaleStatus: CheckStatus =
      top10WhalePct >= 60 ? 'BLOCK' : top10WhalePct >= 35 ? 'CAUTION' : 'PASS';
    checks.push({
      id: 'whale_concentration',
      label: 'Top-10 Whale Share',
      status: whaleStatus,
      value: `${top10WhalePct.toFixed(1)}% of supply`,
      threshold: '<35% PASS / >=60% BLOCK',
      source: whaleSource,
      detail:
        whaleStatus === 'BLOCK'
          ? 'Severe holder concentration — single exit can exhaust AMM depth.'
          : whaleStatus === 'CAUTION'
            ? 'Moderate whale concentration; size down and monitor exits.'
            : 'Broadly distributed top-10 holder base.',
    });
  } else {
    checks.push({
      id: 'whale_concentration',
      label: 'Top-10 Whale Share',
      status: 'UNKNOWN',
      value: 'Unavailable',
      threshold: '<35% PASS / >=60% BLOCK',
      source: 'Unavailable',
      detail:
        'Public RPC rate-limited getTokenLargestAccounts and token info omitted top-10 distribution. Supply a custom RPC URL in Settings for live RPC top-20 breakdown.',
    });
  }

  // 4. Execution Slippage & Liquidity-to-Trade Depth
  const active = execution.active;
  const ltRatio = active.liquidityToTradeRatio;
  let depthStatus: CheckStatus = 'PASS';
  if (pool.reserveUsd < 10_000 || ltRatio < 5 || active.entrySlippagePct >= 5) {
    depthStatus = 'BLOCK';
  } else if (pool.reserveUsd < 50_000 || ltRatio < 20 || !active.withinBudget || active.entrySlippagePct >= 1.5) {
    depthStatus = 'CAUTION';
  }
  checks.push({
    id: 'execution_depth',
    label: 'Depth & Slippage Budget',
    status: depthStatus,
    value: `${active.entrySlippageBps.toFixed(0)} bps (${ltRatio.toFixed(1)}x L/T)`,
    threshold: '>=20x L/T & <=budget',
    source: 'AMM Model',
    detail:
      depthStatus === 'BLOCK'
        ? `Order eats ${active.shareOfPoolPct.toFixed(1)}% of pool TVL with ${active.entrySlippagePct.toFixed(2)}% entry slippage.`
        : depthStatus === 'CAUTION'
          ? `Exceeds ideal depth or slippage target; max safe order is $${Math.round(execution.maxSafeTradeUsd).toLocaleString()}.`
          : `Healthy reserve buffer (${ltRatio.toFixed(1)}x trade size) within slippage budget.`,
  });

  // 5. Wash-Trade / Turnover Anomaly
  const washStatus: CheckStatus =
    washMetrics.anomalyScore >= 70
      ? 'BLOCK'
      : washMetrics.anomalyScore >= 35
        ? 'CAUTION'
        : 'PASS';
  checks.push({
    id: 'wash_anomaly',
    label: 'Wash-Trade Anomaly',
    status: washStatus,
    value: `${washMetrics.anomalyScore}/100 (${washMetrics.turnover24h.toFixed(1)}x Vol/TVL)`,
    threshold: '<35 PASS / >=70 BLOCK',
    source: 'CoinGecko API',
    detail:
      washMetrics.flags.length > 0
        ? washMetrics.flags.join('; ')
        : '24h volume/liquidity turnover and buy/sell mix look organic.',
  });

  // 6. Realized Volatility & Max Drawdown
  if (volatility) {
    const volStatus: CheckStatus =
      volatility.maxDrawdownPct >= 65
        ? 'BLOCK'
        : volatility.maxDrawdownPct >= 35 || volatility.realizedVol24hPct >= 35
          ? 'CAUTION'
          : 'PASS';
    checks.push({
      id: 'volatility_drawdown',
      label: 'Volatility & Max DD',
      status: volStatus,
      value: `${volatility.realizedVol24hPct.toFixed(1)}% 24h Vol / -${volatility.maxDrawdownPct.toFixed(1)}% DD`,
      threshold: '<35% DD PASS / >=65% BLOCK',
      source: 'CoinGecko API',
      detail:
        volStatus === 'BLOCK'
          ? `Severe -${volatility.maxDrawdownPct.toFixed(1)}% peak-to-trough drawdown across last ${volatility.candleCount} ${volatility.timeframe} candles.`
          : volStatus === 'CAUTION'
            ? `Elevated realized volatility (${volatility.realizedVol24hPct.toFixed(1)}% 24h) requires tighter sizing.`
            : `Contained realized volatility and drawdown across recent ${volatility.timeframe} candles.`,
    });
  } else {
    checks.push({
      id: 'volatility_drawdown',
      label: 'Volatility & Max DD',
      status: 'UNKNOWN',
      value: 'No OHLCV candles',
      threshold: '<35% DD PASS / >=65% BLOCK',
      source: 'Unavailable',
      detail: 'OHLCV history unavailable or loading for this pool.',
    });
  }

  const verdict = resolveVerdict(checks);
  const weights: Record<RiskGateCheck['id'], number> = {
    mint_authority: 22,
    freeze_authority: 22,
    whale_concentration: 16,
    execution_depth: 18,
    wash_anomaly: 12,
    volatility_drawdown: 10,
  };
  const compositeRiskScore = Math.min(
    100,
    checks.reduce((acc, c) => acc + statusPenalty(c.status, weights[c.id]), 0),
  );

  const blockers = checks.filter((c) => c.status === 'BLOCK').map((c) => c.label);
  const cautions = checks.filter((c) => c.status === 'CAUTION').map((c) => c.label);

  let summary: string;
  if (verdict === 'BLOCK') {
    summary = `Blocked by ${blockers.join(', ')}. Reduce size or avoid execution until resolved.`;
  } else if (verdict === 'CAUTION') {
    summary = `Proceed with reduced sizing. Watch: ${cautions.join(', ')}.`;
  } else {
    summary = 'All verified on-chain, liquidity, and execution checks pass for this order size.';
  }

  return {
    verdict,
    compositeRiskScore,
    liquidityToTradeRatio: ltRatio,
    washMetrics,
    top10WhalePct,
    whaleSource,
    checks,
    summary,
  };
}
