/**
 * Real live-API verification script (zero mocks).
 * Verifies live CoinGecko GeckoTerminal Solana pools + OHLCV + token info endpoints
 * and live Solana mainnet JSON-RPC getAccountInfo + getTokenLargestAccounts behavior.
 */

const BASE = 'https://api.geckoterminal.com/api/v2';
const SOLANA_RPC = process.env.VITE_SOLANA_RPC_URL || 'https://solana-rpc.publicnode.com';
const FALLBACK_RPC = 'https://api.mainnet-beta.solana.com';
const BONK_MINT = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';

async function fetchJson(label, url) {
  const started = Date.now();
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  const ms = Date.now() - started;
  if (!res.ok) {
    throw new Error(`${label} failed with HTTP ${res.status}`);
  }
  const json = await res.json();
  return { status: res.status, ms, json };
}

async function main() {
  const report = {
    checkedAt: new Date().toISOString(),
    coingecko: [],
    solanaRpc: {},
  };

  // 1. Live trending pools
  const trending = await fetchJson(
    'trending_pools',
    `${BASE}/networks/solana/trending_pools?include=base_token,quote_token,dex&page=1`,
  );
  const pools = trending.json?.data ?? [];
  if (pools.length === 0) throw new Error('trending_pools returned 0 records');
  const firstPool = pools[0];
  const poolAddress = firstPool.attributes?.address;
  const baseMint =
    (firstPool.relationships?.base_token?.data?.id ?? '').replace(/^solana_/, '') || BONK_MINT;

  report.coingecko.push({
    endpoint: 'trending_pools',
    status: trending.status,
    ms: trending.ms,
    records: pools.length,
    samplePool: firstPool.attributes?.name ?? poolAddress,
  });

  // 2. Live OHLCV for top trending pool
  const ohlcv = await fetchJson(
    'pool_ohlcv_1h',
    `${BASE}/networks/solana/pools/${encodeURIComponent(poolAddress)}/ohlcv/hour?aggregate=1&limit=24&currency=usd`,
  );
  const candles = ohlcv.json?.data?.attributes?.ohlcv_list ?? [];
  if (candles.length === 0) throw new Error('pool_ohlcv_1h returned 0 candles');
  report.coingecko.push({
    endpoint: 'pool_ohlcv_1h',
    status: ohlcv.status,
    ms: ohlcv.ms,
    poolAddress,
    candles: candles.length,
  });

  // 3. Live token info (BONK fallback or active baseMint)
  const tokenInfo = await fetchJson(
    'token_info',
    `${BASE}/networks/solana/tokens/${encodeURIComponent(baseMint)}/info`,
  );
  report.coingecko.push({
    endpoint: 'token_info',
    status: tokenInfo.status,
    ms: tokenInfo.ms,
    mint: baseMint,
    symbol: tokenInfo.json?.data?.attributes?.symbol ?? null,
    top10HolderPct: tokenInfo.json?.data?.attributes?.holders?.distribution_percentage?.top_10 ?? null,
  });

  // 4. Live Solana RPC getAccountInfo (mint/freeze/supply)
  const tAcct = Date.now();
  const acctRes = await fetch(SOLANA_RPC, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'getAccountInfo',
      params: [baseMint, { encoding: 'jsonParsed' }],
    }),
  });
  const acctMs = Date.now() - tAcct;
  if (!acctRes.ok) throw new Error(`Solana RPC getAccountInfo failed with HTTP ${acctRes.status}`);
  const acctJson = await acctRes.json();
  const info = acctJson?.result?.value?.data?.parsed?.info;
  if (!info) throw new Error('Solana RPC getAccountInfo returned no parsed mint info');

  report.solanaRpc.getAccountInfo = {
    endpoint: SOLANA_RPC,
    status: acctRes.status,
    ms: acctMs,
    mint: baseMint,
    mintAuthority: info.mintAuthority ?? null,
    freezeAuthority: info.freezeAuthority ?? null,
    decimals: info.decimals ?? null,
    supply: info.supply ?? null,
  };

  // 5. Probe Solana RPC getTokenLargestAccounts (handles public rate-limits gracefully)
  const largestRpc = SOLANA_RPC.includes('publicnode') ? FALLBACK_RPC : SOLANA_RPC;
  const tLarge = Date.now();
  const largeRes = await fetch(largestRpc, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'getTokenLargestAccounts',
      params: [baseMint],
    }),
  });
  const largeMs = Date.now() - tLarge;
  const largeBody = largeRes.ok ? await largeRes.json() : null;
  report.solanaRpc.getTokenLargestAccounts = {
    endpoint: largestRpc,
    status: largeRes.status,
    ms: largeMs,
    accountsReturned: Array.isArray(largeBody?.result?.value)
      ? largeBody.result.value.length
      : 0,
    gracefulFallback: !largeRes.ok || !Array.isArray(largeBody?.result?.value),
  };

  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
