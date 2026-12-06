import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiSettings } from '../types';
import {
  buildEndpointRequest,
  buildOhlcvPath,
  clearApiCache,
  fetchCoinGeckoJson,
  looksLikeSolanaAddress,
  RateLimitError,
} from './coingeckoApi';
import { normalizePoolsPayload, normalizeTokenInfoPayload } from './normalize';

const PUBLIC_SETTINGS: ApiSettings = {
  tier: 'public',
  apiKey: '',
  solanaRpcUrl: 'https://solana-rpc.publicnode.com',
};

describe('coingeckoApi & normalize', () => {
  beforeEach(() => {
    clearApiCache();
  });

  it('routes public, demo, and pro Analyst endpoints with exact headers', () => {
    const pub = buildEndpointRequest('/networks/solana/trending_pools', PUBLIC_SETTINGS);
    expect(pub.url).toBe('https://api.geckoterminal.com/api/v2/networks/solana/trending_pools');
    expect(pub.headers['x-cg-pro-api-key']).toBeUndefined();

    const demo = buildEndpointRequest('/networks/solana/trending_pools', {
      ...PUBLIC_SETTINGS,
      tier: 'demo',
      apiKey: 'CG-demo-123',
    });
    expect(demo.url).toBe('https://api.coingecko.com/api/v3/onchain/networks/solana/trending_pools');
    expect(demo.headers['x-cg-demo-api-key']).toBe('CG-demo-123');

    const pro = buildEndpointRequest('/networks/solana/trending_pools', {
      ...PUBLIC_SETTINGS,
      tier: 'pro',
      apiKey: 'CG-pro-999',
    });
    expect(pro.url).toBe('https://pro-api.coingecko.com/api/v3/onchain/networks/solana/trending_pools');
    expect(pro.headers['x-cg-pro-api-key']).toBe('CG-pro-999');
  });

  it('builds correct OHLCV timeframe paths and validates Solana base58 addresses', () => {
    expect(buildOhlcvPath('PoolAddr123', '15m')).toContain('/ohlcv/minute?aggregate=15');
    expect(buildOhlcvPath('PoolAddr123', '1h')).toContain('/ohlcv/hour?aggregate=1');
    expect(buildOhlcvPath('PoolAddr123', '4h')).toContain('/ohlcv/hour?aggregate=4');

    expect(looksLikeSolanaAddress('DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263')).toBe(true);
    expect(looksLikeSolanaAddress('BONK')).toBe(false);
  });

  it('caches responses and throws RateLimitError on HTTP 429', async () => {
    const mockFetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    ) as unknown as typeof fetch;

    const first = await fetchCoinGeckoJson<{ ok: boolean }>('/test/cache', PUBLIC_SETTINGS, {
      fetchImpl: mockFetch,
    });
    const second = await fetchCoinGeckoJson<{ ok: boolean }>('/test/cache', PUBLIC_SETTINGS, {
      fetchImpl: mockFetch,
    });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    const rateLimitFetch = vi.fn(async () =>
      new Response('Too many requests', { status: 429, headers: { 'retry-after': '12' } }),
    ) as unknown as typeof fetch;

    await expect(
      fetchCoinGeckoJson('/test/429', PUBLIC_SETTINGS, { fetchImpl: rateLimitFetch }),
    ).rejects.toThrow(RateLimitError);

    const cors429Fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;

    await expect(
      fetchCoinGeckoJson('/test/cors-429', PUBLIC_SETTINGS, { fetchImpl: cors429Fetch }),
    ).rejects.toThrow(RateLimitError);

    const ac = new AbortController();
    ac.abort();
    const neverFetch = vi.fn() as unknown as typeof fetch;
    await expect(
      fetchCoinGeckoJson('/test/aborted', PUBLIC_SETTINGS, {
        fetchImpl: neverFetch,
        signal: ac.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(neverFetch).not.toHaveBeenCalled();
  });

  it('normalizes JSON:API pool list and token info payloads', () => {
    const pools = normalizePoolsPayload({
      data: [
        {
          id: 'solana_PoolAddr1',
          type: 'pool',
          attributes: {
            address: 'PoolAddr1',
            name: 'WIF / SOL',
            base_token_price_usd: '1.42',
            reserve_in_usd: '450000',
            volume_usd: { h1: '15000', h24: '600000' },
            price_change_percentage: { h1: '1.5', h24: '-3.2' },
            transactions: { h24: { buys: 400, sells: 380, buyers: 200, sellers: 190 } },
          },
          relationships: {
            base_token: { data: { id: 'solana_MintWif' } },
            quote_token: { data: { id: 'solana_MintSol' } },
            dex: { data: { id: 'raydium' } },
          },
        },
      ],
      included: [
        { id: 'solana_MintWif', type: 'token', attributes: { address: 'MintWif', symbol: 'WIF', name: 'dogwifhat' } },
        { id: 'solana_MintSol', type: 'token', attributes: { address: 'MintSol', symbol: 'SOL' } },
        { id: 'raydium', type: 'dex', attributes: { name: 'Raydium' } },
      ],
    });

    expect(pools).toHaveLength(1);
    expect(pools[0].baseSymbol).toBe('WIF');
    expect(pools[0].reserveUsd).toBe(450_000);
    expect(pools[0].dexName).toBe('Raydium');

    const info = normalizeTokenInfoPayload({
      data: {
        id: 'solana_MintWif',
        attributes: {
          address: 'MintWif',
          symbol: 'WIF',
          gt_score: 84.5,
          holders: { count: 120_000, distribution_percentage: { top_10: '24.6' } },
        },
      },
    });
    expect(info?.top10HolderPct).toBeCloseTo(24.6, 2);
    expect(info?.gtScore).toBe(84.5);
  });
});
