import type { LargestHolderEntry, SolanaMintAudit } from '../types';

interface RpcAccountResponse {
  result?: {
    value?: {
      data?: {
        parsed?: {
          info?: {
            mintAuthority?: string | null;
            freezeAuthority?: string | null;
            decimals?: number;
            supply?: string;
          };
        };
      };
    } | null;
  };
  error?: { code?: number; message?: string };
}

interface RpcLargestAccountsResponse {
  result?: {
    value?: Array<{
      address?: string;
      amount?: string;
      decimals?: number;
      uiAmount?: number | null;
      uiAmountString?: string;
    }>;
  };
  error?: { code?: number; message?: string };
}

const auditCache = new Map<string, SolanaMintAudit>();
const inflightAudit = new Map<string, Promise<SolanaMintAudit>>();

const FALLBACK_RPC_URL = 'https://api.mainnet-beta.solana.com';

export function clearSolanaRpcCache(): void {
  auditCache.clear();
}

export function computeTopHolderConcentration(
  rawSupply: string | null,
  decimals: number | null,
  accounts: Array<{ address?: string; amount?: string; uiAmount?: number | null; uiAmountString?: string }>,
): { top10Pct: number | null; top1Pct: number | null; topHolders: LargestHolderEntry[] } {
  if (!rawSupply || accounts.length === 0) {
    return { top10Pct: null, top1Pct: null, topHolders: [] };
  }

  let totalBig: bigint;
  try {
    totalBig = BigInt(rawSupply);
  } catch {
    return { top10Pct: null, top1Pct: null, topHolders: [] };
  }
  if (totalBig <= 0n) {
    return { top10Pct: null, top1Pct: null, topHolders: [] };
  }

  const totalNum = Number(totalBig);
  const scale = decimals !== null ? Math.pow(10, decimals) : 1;

  const topHolders: LargestHolderEntry[] = [];
  let sumTop10 = 0;

  for (const item of accounts.slice(0, 10)) {
    const rawAmount = item.amount ?? '0';
    let amtBig = 0n;
    try {
      amtBig = BigInt(rawAmount);
    } catch {
      continue;
    }
    const amtNum = Number(amtBig);
    const pct = totalNum > 0 ? Math.min(100, (amtNum / totalNum) * 100) : 0;
    sumTop10 += pct;
    const uiAmount =
      typeof item.uiAmount === 'number' && Number.isFinite(item.uiAmount)
        ? item.uiAmount
        : Number(item.uiAmountString ?? amtNum / scale);

    topHolders.push({
      address: item.address ?? 'unknown',
      rawAmount,
      uiAmount: Number.isFinite(uiAmount) ? uiAmount : 0,
      pctOfSupply: pct,
    });
  }

  return {
    top10Pct: topHolders.length > 0 ? Math.min(100, sumTop10) : null,
    top1Pct: topHolders.length > 0 ? topHolders[0].pctOfSupply : null,
    topHolders,
  };
}

async function postRpc<T>(
  rpcUrl: string,
  method: string,
  params: unknown[],
  fetchImpl: typeof fetch,
): Promise<{ status: number; ok: boolean; payload: T | null; error?: string }> {
  try {
    const res = await fetchImpl(rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    if (!res.ok) {
      return { status: res.status, ok: false, payload: null, error: `HTTP ${res.status}` };
    }
    const payload = (await res.json()) as T;
    return { status: res.status, ok: true, payload };
  } catch (err) {
    return {
      status: 0,
      ok: false,
      payload: null,
      error: err instanceof Error ? err.message : 'RPC request failed',
    };
  }
}

/**
 * Live read-only Solana mainnet JSON-RPC audit:
 * 1. `getAccountInfo` (jsonParsed) -> live Mint Authority, Freeze Authority, Decimals, Supply
 * 2. `getTokenLargestAccounts`     -> live Top-10 whale concentration (gracefully degrades if public RPC throttles)
 */
export async function fetchSolanaMintAudit(
  mintAddress: string,
  rpcUrl: string,
  options: { fetchImpl?: typeof fetch; allowFallbackRpc?: boolean } = {},
): Promise<SolanaMintAudit> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const allowFallbackRpc = options.allowFallbackRpc ?? true;
  const cacheKey = `${rpcUrl}:${mintAddress}`;

  const cached = auditCache.get(cacheKey);
  if (cached) return cached;

  const existing = inflightAudit.get(cacheKey);
  if (existing) return existing;

  const task = (async (): Promise<SolanaMintAudit> => {
    let accountRes = await postRpc<RpcAccountResponse>(
      rpcUrl,
      'getAccountInfo',
      [mintAddress, { encoding: 'jsonParsed' }],
      fetchImpl,
    );

    if (
      (!accountRes.ok || !accountRes.payload?.result?.value?.data?.parsed?.info) &&
      allowFallbackRpc &&
      rpcUrl !== FALLBACK_RPC_URL
    ) {
      accountRes = await postRpc<RpcAccountResponse>(
        FALLBACK_RPC_URL,
        'getAccountInfo',
        [mintAddress, { encoding: 'jsonParsed' }],
        fetchImpl,
      );
    }

    const info = accountRes.payload?.result?.value?.data?.parsed?.info;
    const rawSupply = typeof info?.supply === 'string' ? info.supply : null;
    const decimals = typeof info?.decimals === 'number' ? info.decimals : null;
    const uiSupply =
      rawSupply !== null && decimals !== null
        ? Number(rawSupply) / Math.pow(10, decimals)
        : null;

    const base: SolanaMintAudit = {
      mintAddress,
      mintAuthority: info ? (info.mintAuthority ?? null) : null,
      freezeAuthority: info ? (info.freezeAuthority ?? null) : null,
      decimals,
      rawSupply,
      uiSupply: uiSupply !== null && Number.isFinite(uiSupply) ? uiSupply : null,
      accountSource: info ? 'solana-rpc' : 'unavailable',
      accountError: info
        ? undefined
        : accountRes.payload?.error?.message ?? accountRes.error ?? 'Mint info unavailable',
      largestAccountsStatus: 'unavailable',
      rpcTop10Pct: null,
      rpcTop1Pct: null,
      topHolders: [],
    };

    // Query getTokenLargestAccounts when using a custom RPC (or configured endpoint)
    // Skip redundant blocked call on default publicnode (which returns -32602 blocked),
    // unless caller explicitly provided another RPC or custom fetchImpl in tests.
    const isKnownBlockedPublicNode =
      rpcUrl.includes('solana-rpc.publicnode.com') && options.fetchImpl === undefined;

    if (!isKnownBlockedPublicNode) {
      const largestRes = await postRpc<RpcLargestAccountsResponse>(
        rpcUrl,
        'getTokenLargestAccounts',
        [mintAddress],
        fetchImpl,
      );

      if (largestRes.status === 429) {
        base.largestAccountsStatus = 'rate-limited';
        base.largestAccountsError = 'RPC rate-limited getTokenLargestAccounts (HTTP 429)';
      } else if (largestRes.status === 403 || largestRes.payload?.error?.code === -32602) {
        base.largestAccountsStatus = 'blocked';
        base.largestAccountsError =
          largestRes.payload?.error?.message ?? 'Public RPC restricts getTokenLargestAccounts';
      } else if (largestRes.ok && Array.isArray(largestRes.payload?.result?.value)) {
        const conc = computeTopHolderConcentration(
          base.rawSupply,
          base.decimals,
          largestRes.payload.result.value,
        );
        base.largestAccountsStatus = 'solana-rpc';
        base.rpcTop10Pct = conc.top10Pct;
        base.rpcTop1Pct = conc.top1Pct;
        base.topHolders = conc.topHolders;
      } else {
        base.largestAccountsStatus = 'unavailable';
        base.largestAccountsError =
          largestRes.payload?.error?.message ?? largestRes.error ?? 'Largest accounts unavailable';
      }
    } else {
      base.largestAccountsStatus = 'blocked';
      base.largestAccountsError =
        'Default public RPC restricts getTokenLargestAccounts; falling back to CoinGecko holder distribution.';
    }

    if (base.accountSource === 'solana-rpc') {
      auditCache.set(cacheKey, base);
    }
    return base;
  })();

  inflightAudit.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inflightAudit.delete(cacheKey);
  }
}
