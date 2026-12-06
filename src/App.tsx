import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ApiSettings,
  OhlcvCandle,
  OhlcvTimeframe,
  PoolRecord,
  SolanaMintAudit,
  TokenInfoAudit,
  TradeSide,
} from './types';
import {
  fetchNewSolanaPools,
  fetchPoolOhlcv,
  fetchTokenInfoAudit,
  fetchTrendingSolanaPools,
  loadApiSettings,
  RateLimitError,
  saveApiSettings,
  searchSolanaPools,
} from './lib/coingeckoApi';
import { analyzePoolExecution } from './lib/executionMath';
import { computeVolatilityMetrics } from './lib/volatility';
import { evaluateRiskGate } from './lib/riskGate';
import { clearSolanaRpcCache, fetchSolanaMintAudit } from './lib/solanaRpc';
import {
  buildExecutionTicket,
  serializeTicketCsv,
  serializeTicketJson,
  triggerFileDownload,
} from './lib/ticketExport';
import {
  formatAgeHours,
  formatBps,
  formatPct,
  formatTokenPrice,
  formatUsdCompact,
  formatUsdExact,
  shortenAddress,
} from './lib/format';
import { SlippageCurveChart } from './components/SlippageCurveChart';
import { OhlcvDrawdownChart } from './components/OhlcvDrawdownChart';
import { RiskGatePanel } from './components/RiskGatePanel';
import { ApiSettingsModal } from './components/ApiSettingsModal';

type FeedTab = 'trending' | 'new' | 'search';

const QUICK_SIZES = [250, 1_000, 5_000, 10_000, 25_000, 50_000];
const QUICK_PRESETS = [
  { label: 'BONK', query: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263' },
  { label: 'JUP', query: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' },
  { label: 'WIF', query: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm' },
];

export function App() {
  const [settings, setSettings] = useState<ApiSettings>(() => loadApiSettings());
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [feedTab, setFeedTab] = useState<FeedTab>('trending');
  const [searchInput, setSearchInput] = useState('');
  const [pools, setPools] = useState<PoolRecord[]>([]);
  const [poolsLoading, setPoolsLoading] = useState(true);
  const [poolsError, setPoolsError] = useState<string | null>(null);

  const [selectedPoolAddress, setSelectedPoolAddress] = useState<string | null>(null);

  // Order simulation controls
  const [tradeSizeUsd, setTradeSizeUsd] = useState<number>(2_500);
  const [side, setSide] = useState<TradeSide>('BUY');
  const [feeBps, setFeeBps] = useState<number>(25);
  const [concentration, setConcentration] = useState<number>(1.0);
  const [slippageBudgetBps, setSlippageBudgetBps] = useState<number>(200);

  // Selected pool deep data (OHLCV + Token Info + Live Solana RPC)
  const [timeframe, setTimeframe] = useState<OhlcvTimeframe>('1h');
  const [candles, setCandles] = useState<OhlcvCandle[]>([]);
  const [ohlcvLoading, setOhlcvLoading] = useState(false);
  const [ohlcvError, setOhlcvError] = useState<string | null>(null);

  const [mintAudit, setMintAudit] = useState<SolanaMintAudit | null>(null);
  const [tokenInfo, setTokenInfo] = useState<TokenInfoAudit | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);

  const [copyToast, setCopyToast] = useState<string | null>(null);
  const feedAbortRef = useRef<AbortController | null>(null);

  const selectedPool = useMemo(() => {
    if (pools.length === 0) return null;
    if (selectedPoolAddress) {
      const found = pools.find((p) => p.poolAddress === selectedPoolAddress);
      if (found) return found;
    }
    return pools[0];
  }, [pools, selectedPoolAddress]);

  const loadFeed = useCallback(
    async (tab: FeedTab, queryText = '', bypassCache = false) => {
      feedAbortRef.current?.abort();
      const controller = new AbortController();
      feedAbortRef.current = controller;

      setPoolsLoading(true);
      setPoolsError(null);
      try {
        let result: PoolRecord[] = [];
        if (tab === 'trending') {
          result = await fetchTrendingSolanaPools(settings, bypassCache, controller.signal);
        } else if (tab === 'new') {
          result = await fetchNewSolanaPools(settings, bypassCache, controller.signal);
        } else {
          result = await searchSolanaPools(queryText, settings, bypassCache, controller.signal);
        }
        if (controller.signal.aborted) return;
        setPools(result);
        if (result.length > 0) {
          setSelectedPoolAddress(result[0].poolAddress);
          setFeeBps(result[0].defaultFeeBps);
          setConcentration(result[0].defaultConcentration);
        } else {
          setSelectedPoolAddress(null);
        }
      } catch (err) {
        if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        if (err instanceof RateLimitError) {
          setPoolsError(err.message);
        } else {
          setPoolsError(err instanceof Error ? err.message : 'Failed to load Solana pools');
        }
      } finally {
        if (!controller.signal.aborted) {
          setPoolsLoading(false);
        }
      }
    },
    [settings],
  );

  useEffect(() => {
    void loadFeed('trending');
  }, [loadFeed]);

  // Sync DEX defaults when user selects another pool
  const handleSelectPool = (pool: PoolRecord) => {
    setSelectedPoolAddress(pool.poolAddress);
    setFeeBps(pool.defaultFeeBps);
    setConcentration(pool.defaultConcentration);
  };

  // Load live OHLCV for selected pool & timeframe
  useEffect(() => {
    if (!selectedPool) {
      setCandles([]);
      return;
    }
    const controller = new AbortController();
    setOhlcvLoading(true);
    setOhlcvError(null);

    fetchPoolOhlcv(selectedPool.poolAddress, timeframe, settings, false, controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) setCandles(list);
      })
      .catch((err) => {
        if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        setCandles([]);
        setOhlcvError(err instanceof Error ? err.message : 'Unable to load OHLCV candles');
      })
      .finally(() => {
        if (!controller.signal.aborted) setOhlcvLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [selectedPool, timeframe, settings]);

  // Load live Solana RPC mint/freeze/whale audit + CoinGecko token info
  useEffect(() => {
    if (!selectedPool?.baseMint) {
      setMintAudit(null);
      setTokenInfo(null);
      return;
    }
    const controller = new AbortController();
    setAuditLoading(true);
    setMintAudit(null);
    setTokenInfo(null);

    const mint = selectedPool.baseMint;
    Promise.allSettled([
      fetchSolanaMintAudit(mint, settings.solanaRpcUrl),
      fetchTokenInfoAudit(mint, settings, false, controller.signal),
    ])
      .then(([rpcRes, infoRes]) => {
        if (controller.signal.aborted) return;
        if (rpcRes.status === 'fulfilled') setMintAudit(rpcRes.value);
        if (infoRes.status === 'fulfilled') setTokenInfo(infoRes.value);
      })
      .finally(() => {
        if (!controller.signal.aborted) setAuditLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [selectedPool, settings]);

  const execution = useMemo(() => {
    if (!selectedPool) return null;
    return analyzePoolExecution({
      reserveUsd: selectedPool.reserveUsd,
      spotPriceUsd: selectedPool.priceUsd,
      tradeSizeUsd,
      side,
      feeBps,
      concentrationMultiplier: concentration,
      slippageBudgetBps,
    });
  }, [selectedPool, tradeSizeUsd, side, feeBps, concentration, slippageBudgetBps]);

  const volatility = useMemo(
    () => computeVolatilityMetrics(candles, timeframe),
    [candles, timeframe],
  );

  const riskGate = useMemo(() => {
    if (!selectedPool || !execution) return null;
    return evaluateRiskGate({
      pool: selectedPool,
      execution,
      volatility,
      mintAudit,
      tokenInfo,
    });
  }, [selectedPool, execution, volatility, mintAudit, tokenInfo]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchInput.trim();
    if (!q) return;
    setFeedTab('search');
    void loadFeed('search', q);
  };

  const handlePresetClick = (query: string, label: string) => {
    setSearchInput(label);
    setFeedTab('search');
    void loadFeed('search', query);
  };

  const handleExport = (format: 'json' | 'csv' | 'copy') => {
    if (!selectedPool || !execution || !riskGate) return;
    const ticket = buildExecutionTicket({
      pool: selectedPool,
      side,
      tradeSizeUsd,
      feeBps,
      concentrationMultiplier: concentration,
      slippageBudgetBps,
      execution,
      volatility,
      mintAudit,
      riskGate,
    });

    const slug = `${selectedPool.baseSymbol.toLowerCase()}-${tradeSizeUsd}`;
    if (format === 'json') {
      triggerFileDownload(
        `longtail-ticket-${slug}.json`,
        serializeTicketJson(ticket),
        'application/json',
      );
      setCopyToast('Exported JSON execution ticket');
    } else if (format === 'csv') {
      triggerFileDownload(
        `longtail-ticket-${slug}.csv`,
        serializeTicketCsv(ticket),
        'text/csv;charset=utf-8',
      );
      setCopyToast('Exported CSV execution ticket');
    } else if (navigator.clipboard) {
      void navigator.clipboard.writeText(serializeTicketJson(ticket)).then(() => {
        setCopyToast('Copied JSON ticket to clipboard');
      });
    }
    setTimeout(() => setCopyToast(null), 2600);
  };

  const handleSaveSettings = (next: ApiSettings) => {
    saveApiSettings(next);
    clearSolanaRpcCache();
    setSettings(next);
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-group">
            <div className="brand-mark" aria-hidden="true">
              LT
            </div>
            <div>
              <div className="brand-row">
                <h1 className="brand-name">LongTail Desk</h1>
                <span className="tier-pill">
                  {settings.tier === 'public' ? 'Public $0' : settings.tier.toUpperCase()}
                </span>
              </div>
              <p className="brand-sub">
                Solana Long-Tail Execution, Slippage &amp; Risk Simulator ·{' '}
                <a
                  href="https://www.coingecko.com/en/api"
                  target="_blank"
                  rel="noreferrer"
                >
                  Powered by CoinGecko API
                </a>
              </p>
            </div>
          </div>

          <form className="search-form" onSubmit={handleSearchSubmit}>
            <input
              type="search"
              className="search-input"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Paste Solana mint or symbol (BONK, JUP, WIF)…"
              aria-label="Search Solana pools by mint or symbol"
            />
            <button type="submit" className="btn btn-primary">
              Load
            </button>
          </form>

          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setSettingsOpen(true)}
          >
            API / RPC
          </button>
        </div>
      </header>

      <main className="desk-layout">
        <aside className="pool-rail" aria-label="Solana pool universe">
          <div className="rail-head">
            <div className="tab-strip" role="tablist" aria-label="Pool feed">
              <button
                type="button"
                role="tab"
                aria-selected={feedTab === 'trending'}
                className={`tab-btn ${feedTab === 'trending' ? 'active' : ''}`}
                onClick={() => {
                  setFeedTab('trending');
                  void loadFeed('trending');
                }}
              >
                Trending
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={feedTab === 'new'}
                className={`tab-btn ${feedTab === 'new' ? 'active' : ''}`}
                onClick={() => {
                  setFeedTab('new');
                  void loadFeed('new');
                }}
              >
                New Pools
              </button>
            </div>
            <button
              type="button"
              className="refresh-btn"
              onClick={() => void loadFeed(feedTab, searchInput, true)}
              disabled={poolsLoading}
              title="Refresh live pools"
            >
              ↻
            </button>
          </div>

          <div className="preset-row">
            <span className="preset-label">Quick:</span>
            {QUICK_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className="preset-chip"
                onClick={() => handlePresetClick(p.query, p.label)}
              >
                {p.label}
              </button>
            ))}
          </div>

          {poolsError && (
            <div className="inline-alert">
              <p>{poolsError}</p>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setSettingsOpen(true)}
              >
                Configure API Key
              </button>
            </div>
          )}

          <div className="pool-list">
            {poolsLoading ? (
              Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="pool-skeleton" />
              ))
            ) : pools.length === 0 ? (
              <div className="empty-rail">No Solana pools matched that query.</div>
            ) : (
              pools.slice(0, 20).map((pool) => {
                const isSelected = selectedPool?.poolAddress === pool.poolAddress;
                const turnover =
                  pool.reserveUsd > 0 ? pool.volume24hUsd / pool.reserveUsd : 0;
                return (
                  <button
                    key={pool.poolAddress}
                    type="button"
                    className={`pool-item ${isSelected ? 'selected' : ''}`}
                    onClick={() => handleSelectPool(pool)}
                  >
                    <div className="pool-item-top">
                      <span className="pool-pair">
                        {pool.baseSymbol}/{pool.quoteSymbol}
                      </span>
                      <span
                        className={`mono pool-chg ${
                          (pool.priceChange24hPct ?? 0) >= 0 ? 'text-pass' : 'text-block'
                        }`}
                      >
                        {formatPct(pool.priceChange24hPct, 1, true)}
                      </span>
                    </div>
                    <div className="pool-item-mid">
                      <span className="dex-badge">{pool.dexName}</span>
                      <span className="mono">{formatTokenPrice(pool.priceUsd)}</span>
                    </div>
                    <div className="pool-item-bot mono">
                      <span>TVL {formatUsdCompact(pool.reserveUsd)}</span>
                      <span>24h {formatUsdCompact(pool.volume24hUsd)}</span>
                      <span className={turnover >= 30 ? 'text-warn' : ''}>
                        {turnover.toFixed(1)}x
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        <section className="desk-main" aria-label="Execution simulator workspace">
          {!selectedPool || !execution || !riskGate ? (
            <div className="panel empty-desk">
              <h2>Select a Solana pool to simulate execution</h2>
              <p>
                Pick any live trending/new pool on the left or search by SPL mint address to model
                constant-product slippage, round-trip drag, realized volatility, and live Solana RPC
                mint/freeze/whale gates.
              </p>
            </div>
          ) : (
            <>
              <div className="pool-header-card">
                <div className="pool-id-block">
                  <div className="pool-title-row">
                    <h2 className="pool-heading">
                      {selectedPool.baseSymbol} / {selectedPool.quoteSymbol}
                    </h2>
                    <span className="dex-badge">{selectedPool.dexName}</span>
                    <span
                      className={`verdict-pill verdict-${riskGate.verdict.toLowerCase()}`}
                    >
                      GATE: {riskGate.verdict}
                    </span>
                  </div>
                  <div className="pool-links mono">
                    <span>Mint {shortenAddress(selectedPool.baseMint, 6, 4)}</span>
                    <span>Age {formatAgeHours(selectedPool.poolAgeHours)}</span>
                    <span>TVL {formatUsdCompact(selectedPool.reserveUsd)}</span>
                    <span>24h Vol {formatUsdCompact(selectedPool.volume24hUsd)}</span>
                    <a
                      href={`https://solscan.io/token/${selectedPool.baseMint}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Solscan ↗
                    </a>
                    <a
                      href={`https://www.geckoterminal.com/solana/pools/${selectedPool.poolAddress}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      GeckoTerminal ↗
                    </a>
                  </div>
                </div>

                <div className="ticket-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => handleExport('json')}
                  >
                    Export JSON Ticket
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => handleExport('csv')}
                  >
                    Export CSV
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => handleExport('copy')}
                  >
                    Copy JSON
                  </button>
                </div>
              </div>

              {copyToast && (
                <div className="toast-banner" role="status">
                  {copyToast}
                </div>
              )}

              <div className="controls-bar">
                <div className="control-group size-group">
                  <label htmlFor="trade-size-input">Order Size (USD)</label>
                  <div className="size-input-row">
                    <input
                      id="trade-size-input"
                      type="number"
                      min={50}
                      max={250000}
                      step={100}
                      value={tradeSizeUsd}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val) && val > 0) setTradeSizeUsd(val);
                      }}
                      className="mono"
                    />
                    <div className="quick-pills">
                      {QUICK_SIZES.map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          className={`pill-btn mono ${tradeSizeUsd === sz ? 'active' : ''}`}
                          onClick={() => setTradeSizeUsd(sz)}
                        >
                          {sz >= 1000 ? `$${sz / 1000}K` : `$${sz}`}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="control-group">
                  <label>Side</label>
                  <div className="seg-toggle">
                    <button
                      type="button"
                      className={side === 'BUY' ? 'active-buy' : ''}
                      onClick={() => setSide('BUY')}
                    >
                      BUY
                    </button>
                    <button
                      type="button"
                      className={side === 'SELL' ? 'active-sell' : ''}
                      onClick={() => setSide('SELL')}
                    >
                      SELL
                    </button>
                  </div>
                </div>

                <div className="control-group">
                  <label htmlFor="fee-bps-input">Pool Fee (bps)</label>
                  <input
                    id="fee-bps-input"
                    type="number"
                    min={1}
                    max={500}
                    step={5}
                    value={feeBps}
                    onChange={(e) => setFeeBps(Math.max(1, Number(e.target.value) || 25))}
                    className="mono narrow-input"
                  />
                </div>

                <div className="control-group">
                  <label htmlFor="budget-select">Slippage Budget</label>
                  <select
                    id="budget-select"
                    value={slippageBudgetBps}
                    onChange={(e) => setSlippageBudgetBps(Number(e.target.value))}
                    className="mono"
                  >
                    <option value={100}>1.0% (100 bps)</option>
                    <option value={200}>2.0% (200 bps)</option>
                    <option value={300}>3.0% (300 bps)</option>
                    <option value={500}>5.0% (500 bps)</option>
                  </select>
                </div>

                <div className="control-group">
                  <label htmlFor="conc-select">Curve Depth</label>
                  <select
                    id="conc-select"
                    value={concentration}
                    onChange={(e) => setConcentration(Number(e.target.value))}
                    className="mono"
                  >
                    <option value={0.75}>0.75× Thin</option>
                    <option value={1.0}>1.0× CPMM</option>
                    <option value={1.5}>1.5× DLMM</option>
                    <option value={1.8}>1.8× CLMM</option>
                    <option value={2.5}>2.5× Tight</option>
                  </select>
                </div>
              </div>

              <div className="kpi-grid">
                <div className="kpi-card">
                  <span className="kpi-label">Entry Slippage ({side})</span>
                  <span
                    className={`kpi-value mono ${
                      execution.active.withinBudget ? 'text-pass' : 'text-block'
                    }`}
                  >
                    {formatBps(execution.active.entrySlippageBps)}
                  </span>
                  <span className="kpi-meta mono">
                    Impact {formatPct(execution.active.priceImpactPct)} · Exec{' '}
                    {formatTokenPrice(execution.active.effectivePriceUsd)}
                  </span>
                </div>

                <div className="kpi-card">
                  <span className="kpi-label">Round-Trip Cost</span>
                  <span className="kpi-value mono">
                    {formatUsdExact(execution.active.roundTripTotalUsd)}
                  </span>
                  <span className="kpi-meta mono">
                    {formatPct(execution.active.roundTripTotalPct)} drag · BE{' '}
                    {formatPct(execution.active.breakEvenMovePct, 2, true)}
                  </span>
                </div>

                <div className="kpi-card">
                  <span className="kpi-label">
                    Max Safe Size ({(slippageBudgetBps / 100).toFixed(1)}%)
                  </span>
                  <span className="kpi-value mono text-cyan">
                    {formatUsdCompact(execution.maxSafeTradeUsd)}
                  </span>
                  <span className="kpi-meta mono">
                    L/T {execution.active.liquidityToTradeRatio.toFixed(1)}x ·{' '}
                    {formatPct(execution.active.shareOfPoolPct, 2)} of TVL
                  </span>
                </div>

                <div className="kpi-card">
                  <span className="kpi-label">Realized Vol &amp; Max DD</span>
                  <span className="kpi-value mono">
                    {volatility ? formatPct(volatility.realizedVol24hPct, 1) : '—'}
                  </span>
                  <span className="kpi-meta mono">
                    {volatility
                      ? `Max DD -${formatPct(volatility.maxDrawdownPct, 1)} (${volatility.timeframe})`
                      : ohlcvLoading
                        ? 'Loading OHLCV…'
                        : 'OHLCV unavailable'}
                  </span>
                </div>
              </div>

              <div className="two-col-grid">
                <SlippageCurveChart
                  analysis={execution}
                  activeTradeSizeUsd={tradeSizeUsd}
                  slippageBudgetBps={slippageBudgetBps}
                  onSelectTradeSize={(sz) => setTradeSizeUsd(sz)}
                />
                <OhlcvDrawdownChart
                  candles={candles}
                  volatility={volatility}
                  timeframe={timeframe}
                  loading={ohlcvLoading}
                  error={ohlcvError}
                  onChangeTimeframe={setTimeframe}
                />
              </div>

              <RiskGatePanel
                pool={selectedPool}
                execution={execution}
                riskGate={riskGate}
                mintAudit={mintAudit}
                auditLoading={auditLoading}
              />
            </>
          )}
        </section>
      </main>

      <footer className="desk-footer">
        <div className="footer-inner">
          <span>
            LongTail Desk · Deterministic Solana AMM Execution &amp; Risk Simulator · Powered by{' '}
            <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
              CoinGecko API
            </a>{' '}
            &amp; Live Solana Mainnet RPC
          </span>
          <span className="mono">Informational analytics only · Not financial advice</span>
        </div>
      </footer>

      {settingsOpen && (
        <ApiSettingsModal
          settings={settings}
          onSave={handleSaveSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}

export default App;
