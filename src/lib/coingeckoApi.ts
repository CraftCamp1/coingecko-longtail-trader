import type {
  ApiSettings,
  OhlcvCandle,
  OhlcvTimeframe,
  PoolRecord,
  TokenInfoAudit,
} from '../types';
import {
  normalizePoolsPayload,
  normalizeTokenInfoPayload,
  type GeckoOhlcvPayload,
  type GeckoPoolListPayload,
  type GeckoTokenInfoPayload,
} from './normalize';
import { normalizeOhlcvList } from './volatility';

const CACHE_TTL_MS = 90_000;
const STORAGE_KEY_SETTINGS = 'longtail_desk_api_settings_v1';
const CACHE_PREFIX = 'ltd_cache:';

export const DEFAULT_SOLANA_RPC =
  (import.meta.env?.VITE_SOLANA_RPC_URL as string | undefined) ||
  'https://solana-rpc.publicnode.com';

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const memoryCache = new Map<string, CacheEntry<unknown>>();
const inflight = new Map<string, Promise<unknown>>();
const PUBLIC_MIN_GAP_MS = 9_500;
let publicQueueTail: Promise<void> = Promise.resolve();
let lastPublicCompleteMs = 0;

function createAbortError(): Error {
  const err = new Error('Request aborted');
  err.name = 'AbortError';
  return err;
}

function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) return Promise.reject(createAbortError());
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function runPacedPublic<T>(
  tier: ApiSettings['tier'],
  hasCustomFetch: boolean,
  signal: AbortSignal | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  if (tier !== 'public' || hasCustomFetch) {
    if (signal?.aborted) return Promise.reject(createAbortError());
    return fn();
  }
  if (signal?.aborted) return Promise.reject(createAbortError());

  const prev = publicQueueTail;
  let release!: () => void;
  publicQueueTail = new Promise<void>((resolve) => {
    release = resolve;
  });

  return prev.then(async () => {
    try {
      if (signal?.aborted) throw createAbortError();
      const elapsed = Date.now() - lastPublicCompleteMs;
      if (lastPublicCompleteMs > 0 && elapsed < PUBLIC_MIN_GAP_MS) {
        await waitWithAbort(PUBLIC_MIN_GAP_MS - elapsed, signal);
      }
      if (signal?.aborted) throw createAbortError();
      try {
        return await fn();
      } finally {
        lastPublicCompleteMs = Date.now();
      }
    } finally {
      release();
    }
  });
}

export class RateLimitError extends Error {
  readonly retryAfterSeconds: number;
  constructor(retryAfterSeconds: number, message?: string) {
    super(
      message ??
        `CoinGecko API rate limit reached. Retry in ${retryAfterSeconds}s or configure a CoinGecko Demo/Analyst key in API Settings.`,
    );
    this.name = 'RateLimitError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function loadApiSettings(): ApiSettings {
  const envKey = (import.meta.env?.VITE_COINGECKO_API_KEY as string | undefined) ?? '';
  const envTierRaw =
    (import.meta.env?.VITE_COINGECKO_API_TIER as string | undefined) ?? 'public';
  const envTier = envTierRaw === 'pro' || envTierRaw === 'demo' ? envTierRaw : 'public';

  const fallback: ApiSettings = {
    tier: envKey ? envTier : 'public',
    apiKey: envKey,
    solanaRpcUrl: DEFAULT_SOLANA_RPC,
  };

  if (typeof window === 'undefined' || !window.localStorage) return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_SETTINGS);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ApiSettings>;
    const tier =
      parsed.tier === 'pro' || parsed.tier === 'demo' || parsed.tier === 'public'
        ? parsed.tier
        : fallback.tier;
    return {
      tier,
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : fallback.apiKey,
      solanaRpcUrl:
        typeof parsed.solanaRpcUrl === 'string' && parsed.solanaRpcUrl.startsWith('http')
          ? parsed.solanaRpcUrl.trim()
          : fallback.solanaRpcUrl,
    };
  } catch {
    return fallback;
  }
}

export function saveApiSettings(settings: ApiSettings): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  window.localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(settings));
  clearApiCache();
}

export function clearApiCache(): void {
  memoryCache.clear();
  if (typeof window !== 'undefined' && window.sessionStorage) {
    for (let i = window.sessionStorage.length - 1; i >= 0; i--) {
      const k = window.sessionStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) {
        window.sessionStorage.removeItem(k);
      }
    }
  }
}

/**
 * CoinGecko Solana On-Chain API URL routing:
 * - public ($0, no key): https://api.geckoterminal.com/api/v2
 * - demo:                https://api.coingecko.com/api/v3/onchain + x-cg-demo-api-key
 * - pro (Analyst/Pro):   https://pro-api.coingecko.com/api/v3/onchain + x-cg-pro-api-key
 */
export function buildEndpointRequest(
  path: string,
  settings: ApiSettings,
): { url: string; headers: Record<string, string> } {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const headers: Record<string, string> = { Accept: 'application/json' };

  if (settings.apiKey && settings.tier === 'pro') {
    headers['x-cg-pro-api-key'] = settings.apiKey;
    return {
      url: `https://pro-api.coingecko.com/api/v3/onchain${cleanPath}`,
      headers,
    };
  }

  if (settings.apiKey && settings.tier === 'demo') {
    headers['x-cg-demo-api-key'] = settings.apiKey;
    return {
      url: `https://api.coingecko.com/api/v3/onchain${cleanPath}`,
      headers,
    };
  }

  return {
    url: `https://api.geckoterminal.com/api/v2${cleanPath}`,
    headers,
  };
}

function readCache<T>(key: string): T | null {
  const now = Date.now();
  const mem = memoryCache.get(key);
  if (mem && mem.expiresAt > now) return mem.data as T;

  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      const raw = window.sessionStorage.getItem(`${CACHE_PREFIX}${key}`);
      if (raw) {
        const parsed = JSON.parse(raw) as CacheEntry<T>;
        if (parsed.expiresAt > now) {
          memoryCache.set(key, parsed);
          return parsed.data;
        }
        window.sessionStorage.removeItem(`${CACHE_PREFIX}${key}`);
      }
    } catch {
      // Ignore storage restrictions
    }
  }
  return null;
}

function writeCache<T>(key: string, data: T): void {
  const entry: CacheEntry<T> = { data, expiresAt: Date.now() + CACHE_TTL_MS };
  memoryCache.set(key, entry);
  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      window.sessionStorage.setItem(`${CACHE_PREFIX}${key}`, JSON.stringify(entry));
    } catch {
      // Ignore quota limits
    }
  }
}

export async function fetchCoinGeckoJson<T>(
  path: string,
  settings: ApiSettings,
  options: { bypassCache?: boolean; fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<T> {
  const { url, headers } = buildEndpointRequest(path, settings);
  const cacheKey = `${settings.tier}:${path}`;

  if (!options.bypassCache) {
    const cached = readCache<T>(cacheKey);
    if (cached !== null) return cached;
  }

  if (!options.signal && !options.bypassCache) {
    const existing = inflight.get(cacheKey);
    if (existing) return existing as Promise<T>;
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const task = runPacedPublic(
    settings.tier,
    options.fetchImpl !== undefined,
    options.signal,
    async () => {
      if (!options.bypassCache) {
        const cachedAfterWait = readCache<T>(cacheKey);
        if (cachedAfterWait !== null) return cachedAfterWait;
      }
      let response: Response;
      try {
        response = await fetchFn(url, { headers, signal: options.signal });
      } catch (err) {
        if (options.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
          throw err;
        }
        // GeckoTerminal Cloudflare 429 responses omit CORS headers in browsers, surfacing as TypeError
        throw new RateLimitError(20);
      }
      if (response.status === 429) {
        const retryHeader = Number(response.headers.get('retry-after'));
        const retrySec = Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader : 20;
        throw new RateLimitError(retrySec);
      }
      if (!response.ok) {
        throw new Error(`CoinGecko API error (HTTP ${response.status})`);
      }
      const json = (await response.json()) as T;
      writeCache(cacheKey, json);
      return json;
    },
  );

  if (!options.signal) {
    inflight.set(cacheKey, task);
  }
  try {
    return await task;
  } finally {
    if (!options.signal) {
      inflight.delete(cacheKey);
    }
  }
}

export function looksLikeSolanaAddress(input: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(input.trim());
}

export async function fetchTrendingSolanaPools(
  settings: ApiSettings,
  bypassCache = false,
  signal?: AbortSignal,
): Promise<PoolRecord[]> {
  const payload = await fetchCoinGeckoJson<GeckoPoolListPayload>(
    '/networks/solana/trending_pools?include=base_token,quote_token,dex&page=1',
    settings,
    { bypassCache, signal },
  );
  return normalizePoolsPayload(payload);
}

export async function fetchNewSolanaPools(
  settings: ApiSettings,
  bypassCache = false,
  signal?: AbortSignal,
): Promise<PoolRecord[]> {
  const payload = await fetchCoinGeckoJson<GeckoPoolListPayload>(
    '/networks/solana/new_pools?include=base_token,quote_token,dex&page=1',
    settings,
    { bypassCache, signal },
  );
  return normalizePoolsPayload(payload);
}

export async function searchSolanaPools(
  query: string,
  settings: ApiSettings,
  bypassCache = false,
  signal?: AbortSignal,
): Promise<PoolRecord[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  if (looksLikeSolanaAddress(trimmed)) {
    try {
      const payload = await fetchCoinGeckoJson<GeckoPoolListPayload>(
        `/networks/solana/tokens/${encodeURIComponent(trimmed)}/pools?include=base_token,quote_token,dex&page=1`,
        settings,
        { bypassCache, signal },
      );
      const pools = normalizePoolsPayload(payload);
      if (pools.length > 0) return pools;
    } catch (err) {
      if (err instanceof RateLimitError || (err instanceof Error && err.name === 'AbortError')) {
        throw err;
      }
    }
  }

  const payload = await fetchCoinGeckoJson<GeckoPoolListPayload>(
    `/search/pools?query=${encodeURIComponent(trimmed)}&network=solana&include=base_token,quote_token,dex`,
    settings,
    { bypassCache, signal },
  );
  return normalizePoolsPayload(payload);
}

export function buildOhlcvPath(poolAddress: string, timeframe: OhlcvTimeframe): string {
  const encoded = encodeURIComponent(poolAddress);
  if (timeframe === '15m') {
    return `/networks/solana/pools/${encoded}/ohlcv/minute?aggregate=15&limit=48&currency=usd`;
  }
  if (timeframe === '4h') {
    return `/networks/solana/pools/${encoded}/ohlcv/hour?aggregate=4&limit=42&currency=usd`;
  }
  return `/networks/solana/pools/${encoded}/ohlcv/hour?aggregate=1&limit=48&currency=usd`;
}

export async function fetchPoolOhlcv(
  poolAddress: string,
  timeframe: OhlcvTimeframe,
  settings: ApiSettings,
  bypassCache = false,
  signal?: AbortSignal,
): Promise<OhlcvCandle[]> {
  const payload = await fetchCoinGeckoJson<GeckoOhlcvPayload>(
    buildOhlcvPath(poolAddress, timeframe),
    settings,
    { bypassCache, signal },
  );
  return normalizeOhlcvList(payload.data?.attributes?.ohlcv_list);
}

export async function fetchTokenInfoAudit(
  mintAddress: string,
  settings: ApiSettings,
  bypassCache = false,
  signal?: AbortSignal,
): Promise<TokenInfoAudit | null> {
  const payload = await fetchCoinGeckoJson<GeckoTokenInfoPayload>(
    `/networks/solana/tokens/${encodeURIComponent(mintAddress)}/info`,
    settings,
    { bypassCache, signal },
  );
  return normalizeTokenInfoPayload(payload);
}
