export type ApiTier = 'public' | 'demo' | 'pro';

export interface ApiSettings {
  tier: ApiTier;
  apiKey: string;
  solanaRpcUrl: string;
}

export type TradeSide = 'BUY' | 'SELL';

export type OhlcvTimeframe = '15m' | '1h' | '4h';

export type RiskGateVerdict = 'PASS' | 'CAUTION' | 'BLOCK';

export type CheckStatus = 'PASS' | 'CAUTION' | 'BLOCK' | 'UNKNOWN';

export interface PoolRecord {
  poolAddress: string;
  name: string;
  dexId: string;
  dexName: string;
  baseSymbol: string;
  baseName: string;
  baseMint: string;
  quoteSymbol: string;
  quoteMint: string;
  priceUsd: number;
  reserveUsd: number;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number;
  volume1hUsd: number;
  priceChange1hPct: number | null;
  priceChange24hPct: number | null;
  buys24h: number;
  sells24h: number;
  buyers24h: number;
  sellers24h: number;
  poolCreatedAt: string | null;
  poolAgeHours: number | null;
  defaultFeeBps: number;
  defaultConcentration: number;
}

export interface OhlcvCandle {
  timestampSec: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volumeUsd: number;
}

export interface TokenInfoAudit {
  mintAddress: string;
  symbol: string | null;
  name: string | null;
  gtScore: number | null;
  top10HolderPct: number | null;
  holderCount: number | null;
  isMintableFlag: boolean | null;
  isFreezableFlag: boolean | null;
}

export interface LargestHolderEntry {
  address: string;
  rawAmount: string;
  uiAmount: number;
  pctOfSupply: number;
}

export interface SolanaMintAudit {
  mintAddress: string;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  decimals: number | null;
  rawSupply: string | null;
  uiSupply: number | null;
  accountSource: 'solana-rpc' | 'unavailable';
  accountError?: string;
  largestAccountsStatus: 'solana-rpc' | 'rate-limited' | 'blocked' | 'unavailable';
  largestAccountsError?: string;
  rpcTop10Pct: number | null;
  rpcTop1Pct: number | null;
  topHolders: LargestHolderEntry[];
}

export interface ExecutionParams {
  reserveUsd: number;
  spotPriceUsd: number;
  tradeSizeUsd: number;
  side: TradeSide;
  feeBps: number;
  concentrationMultiplier: number;
  slippageBudgetBps: number;
}

export interface SlippagePoint {
  tradeSizeUsd: number;
  effectiveQuoteReserveUsd: number;
  priceImpactPct: number;
  priceImpactBps: number;
  feeBps: number;
  entrySlippagePct: number;
  entrySlippageBps: number;
  effectivePriceUsd: number;
  estimatedTokens: number;
  entryCostUsd: number;
  roundTripFeeUsd: number;
  roundTripImpactUsd: number;
  estimatedSpreadUsd: number;
  roundTripTotalUsd: number;
  roundTripTotalBps: number;
  roundTripTotalPct: number;
  breakEvenMovePct: number;
  liquidityToTradeRatio: number;
  shareOfPoolPct: number;
  withinBudget: boolean;
}

export interface ExecutionAnalysis {
  active: SlippagePoint;
  curve: SlippagePoint[];
  maxSafeTradeUsd: number;
  effectiveQuoteReserveUsd: number;
  estimatedHalfSpreadBps: number;
}

export interface VolatilityMetrics {
  timeframe: OhlcvTimeframe;
  candleCount: number;
  barVolatilityPct: number;
  realizedVol24hPct: number;
  annualizedVolPct: number;
  maxDrawdownPct: number;
  closeToCloseDrawdownPct: number;
  peakPriceUsd: number;
  troughPriceUsd: number;
  peakTimestampSec: number | null;
  troughTimestampSec: number | null;
  latestCloseUsd: number;
  periodReturnPct: number;
  highPriceUsd: number;
  lowPriceUsd: number;
  avgBarVolumeUsd: number;
}

export interface WashTradeMetrics {
  turnover24h: number;
  buyRatioPct: number | null;
  totalTxns24h: number;
  avgTradeSizeUsd: number | null;
  anomalyScore: number;
  classification: 'NORMAL' | 'ELEVATED_CHURN' | 'WASH_RISK' | 'LOW_ACTIVITY';
  flags: string[];
}

export interface RiskGateCheck {
  id:
    | 'mint_authority'
    | 'freeze_authority'
    | 'whale_concentration'
    | 'execution_depth'
    | 'wash_anomaly'
    | 'volatility_drawdown';
  label: string;
  status: CheckStatus;
  value: string;
  threshold: string;
  source: 'Solana RPC' | 'CoinGecko API' | 'AMM Model' | 'Unavailable';
  detail: string;
}

export interface RiskGateResult {
  verdict: RiskGateVerdict;
  compositeRiskScore: number;
  liquidityToTradeRatio: number;
  washMetrics: WashTradeMetrics;
  top10WhalePct: number | null;
  whaleSource: 'Solana RPC' | 'CoinGecko API' | 'Unavailable';
  checks: RiskGateCheck[];
  summary: string;
}

export interface ExecutionTicket {
  ticketId: string;
  generatedAtUtc: string;
  venue: string;
  poolAddress: string;
  pair: string;
  baseMint: string;
  quoteSymbol: string;
  side: TradeSide;
  tradeSizeUsd: number;
  feeBps: number;
  concentrationMultiplier: number;
  slippageBudgetBps: number;
  execution: {
    spotPriceUsd: number;
    effectivePriceUsd: number;
    priceImpactPct: number;
    entrySlippageBps: number;
    roundTripTotalUsd: number;
    roundTripTotalBps: number;
    breakEvenMovePct: number;
    maxSafeTradeUsd: number;
    liquidityToTradeRatio: number;
  };
  volatility: {
    timeframe: OhlcvTimeframe;
    candleCount: number;
    realizedVol24hPct: number;
    annualizedVolPct: number;
    maxDrawdownPct: number;
  } | null;
  riskGate: {
    verdict: RiskGateVerdict;
    compositeRiskScore: number;
    washAnomalyScore: number;
    turnover24h: number;
    mintAuthority: string | null;
    freezeAuthority: string | null;
    top10WhalePct: number | null;
    whaleSource: string;
    checks: RiskGateCheck[];
  };
  slippageLadder: Array<{
    tradeSizeUsd: number;
    priceImpactPct: number;
    entrySlippageBps: number;
    roundTripTotalUsd: number;
    roundTripTotalBps: number;
  }>;
}
