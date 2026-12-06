import { describe, expect, it } from 'vitest';
import type { PoolRecord, SolanaMintAudit, TokenInfoAudit, VolatilityMetrics } from '../types';
import { analyzePoolExecution } from './executionMath';
import { computeWashTradeMetrics, evaluateRiskGate } from './riskGate';
import {
  buildExecutionTicket,
  serializeTicketCsv,
  serializeTicketJson,
} from './ticketExport';

const HEALTHY_POOL: PoolRecord = {
  poolAddress: 'Pool111111111111111111111111111111111111111',
  name: 'BONK / SOL',
  dexId: 'raydium',
  dexName: 'Raydium',
  baseSymbol: 'BONK',
  baseName: 'Bonk',
  baseMint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  quoteSymbol: 'SOL',
  quoteMint: 'So11111111111111111111111111111111111111112',
  priceUsd: 0.000025,
  reserveUsd: 1_500_000,
  fdvUsd: 1_500_000_000,
  marketCapUsd: 1_400_000_000,
  volume24hUsd: 3_000_000,
  volume1hUsd: 120_000,
  priceChange1hPct: 1.2,
  priceChange24hPct: 5.4,
  buys24h: 1200,
  sells24h: 1100,
  buyers24h: 700,
  sellers24h: 650,
  poolCreatedAt: '2024-01-01T00:00:00Z',
  poolAgeHours: 10_000,
  defaultFeeBps: 25,
  defaultConcentration: 1.0,
};

const CLEAN_MINT: SolanaMintAudit = {
  mintAddress: HEALTHY_POOL.baseMint,
  mintAuthority: null,
  freezeAuthority: null,
  decimals: 5,
  rawSupply: '100000000000',
  uiSupply: 1_000_000,
  accountSource: 'solana-rpc',
  largestAccountsStatus: 'solana-rpc',
  rpcTop10Pct: 18.4,
  rpcTop1Pct: 4.1,
  topHolders: [],
};

const CALM_VOL: VolatilityMetrics = {
  timeframe: '1h',
  candleCount: 48,
  barVolatilityPct: 1.5,
  realizedVol24hPct: 7.3,
  annualizedVolPct: 140.0,
  maxDrawdownPct: 12.0,
  closeToCloseDrawdownPct: 9.0,
  peakPriceUsd: 0.000027,
  troughPriceUsd: 0.00002376,
  peakTimestampSec: 100,
  troughTimestampSec: 200,
  latestCloseUsd: 0.000025,
  periodReturnPct: 2.1,
  highPriceUsd: 0.000027,
  lowPriceUsd: 0.00002376,
  avgBarVolumeUsd: 62_000,
};

describe('riskGate & ticketExport', () => {
  it('returns PASS on clean RPC authorities, deep pool, organic flow, and calm volatility', () => {
    const execution = analyzePoolExecution({
      reserveUsd: HEALTHY_POOL.reserveUsd,
      spotPriceUsd: HEALTHY_POOL.priceUsd,
      tradeSizeUsd: 1_000,
      side: 'BUY',
      feeBps: 25,
      concentrationMultiplier: 1.0,
      slippageBudgetBps: 200,
    });

    const gate = evaluateRiskGate({
      pool: HEALTHY_POOL,
      execution,
      volatility: CALM_VOL,
      mintAudit: CLEAN_MINT,
      tokenInfo: null,
    });

    expect(gate.verdict).toBe('PASS');
    expect(gate.compositeRiskScore).toBe(0);
    expect(gate.top10WhalePct).toBe(18.4);
    expect(gate.whaleSource).toBe('Solana RPC');

    const ticket = buildExecutionTicket({
      pool: HEALTHY_POOL,
      side: 'BUY',
      tradeSizeUsd: 1_000,
      feeBps: 25,
      concentrationMultiplier: 1.0,
      slippageBudgetBps: 200,
      execution,
      volatility: CALM_VOL,
      mintAudit: CLEAN_MINT,
      riskGate: gate,
      now: new Date('2026-12-06T12:00:00Z'),
    });

    const json = serializeTicketJson(ticket);
    expect(JSON.parse(json).riskGate.verdict).toBe('PASS');
    const csv = serializeTicketCsv(ticket);
    const lines = csv.trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('BONK/SOL');
    expect(lines[1]).toContain('PASS');
  });

  it('triggers BLOCK on active mint/freeze authority or extreme whale concentration via CoinGecko fallback', () => {
    const execution = analyzePoolExecution({
      reserveUsd: HEALTHY_POOL.reserveUsd,
      spotPriceUsd: HEALTHY_POOL.priceUsd,
      tradeSizeUsd: 1_000,
      side: 'BUY',
      feeBps: 25,
      concentrationMultiplier: 1.0,
      slippageBudgetBps: 200,
    });

    const riskyMint: SolanaMintAudit = {
      ...CLEAN_MINT,
      mintAuthority: 'Admin1111111111111111111111111111111111111',
      freezeAuthority: 'Freeze111111111111111111111111111111111111',
      largestAccountsStatus: 'blocked',
      rpcTop10Pct: null,
    };
    const tokenInfo: TokenInfoAudit = {
      mintAddress: HEALTHY_POOL.baseMint,
      symbol: 'BONK',
      name: 'Bonk',
      gtScore: 40,
      top10HolderPct: 68.5,
      holderCount: 120,
      isMintableFlag: true,
      isFreezableFlag: true,
    };

    const gate = evaluateRiskGate({
      pool: HEALTHY_POOL,
      execution,
      volatility: CALM_VOL,
      mintAudit: riskyMint,
      tokenInfo,
    });

    expect(gate.verdict).toBe('BLOCK');
    expect(gate.whaleSource).toBe('CoinGecko API');
    expect(gate.top10WhalePct).toBe(68.5);
    expect(gate.checks.filter((c) => c.status === 'BLOCK').length).toBeGreaterThanOrEqual(3);
  });

  it('flags wash-trade churn on extreme volume/liquidity turnover and one-sided order flow', () => {
    const washPool: PoolRecord = {
      ...HEALTHY_POOL,
      reserveUsd: 15_000,
      volume24hUsd: 1_200_000, // 80x turnover
      buys24h: 950,
      sells24h: 50, // 95% buys
      buyers24h: 20,
      sellers24h: 10, // 33 tx/wallet
    };
    const wash = computeWashTradeMetrics(washPool);
    expect(wash.turnover24h).toBeCloseTo(80, 3);
    expect(wash.anomalyScore).toBeGreaterThanOrEqual(75);
    expect(wash.classification).toBe('WASH_RISK');
  });
});
