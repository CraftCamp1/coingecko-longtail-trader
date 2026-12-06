import type { PoolRecord, TokenInfoAudit } from '../types';
import { inferDexDefaults } from './executionMath';

export interface GeckoIncludedItem {
  id: string;
  type: string;
  attributes?: {
    address?: string;
    name?: string;
    symbol?: string;
  };
}

export interface GeckoPoolItem {
  id: string;
  type: string;
  attributes?: {
    address?: string;
    name?: string;
    base_token_price_usd?: string | null;
    reserve_in_usd?: string | null;
    fdv_usd?: string | null;
    market_cap_usd?: string | null;
    pool_created_at?: string | null;
    pool_fee_percentage?: string | number | null;
    price_change_percentage?: {
      h1?: string | null;
      h24?: string | null;
    };
    volume_usd?: {
      h1?: string | null;
      h24?: string | null;
    };
    transactions?: {
      h24?: {
        buys?: number;
        sells?: number;
        buyers?: number;
        sellers?: number;
      };
    };
  };
  relationships?: {
    base_token?: { data?: { id?: string } };
    quote_token?: { data?: { id?: string } };
    dex?: { data?: { id?: string } };
  };
}

export interface GeckoPoolListPayload {
  data?: GeckoPoolItem[];
  included?: GeckoIncludedItem[];
}

export interface GeckoOhlcvPayload {
  data?: {
    id?: string;
    type?: string;
    attributes?: {
      ohlcv_list?: unknown;
    };
  };
}

export interface GeckoTokenInfoPayload {
  data?: {
    id?: string;
    attributes?: {
      address?: string;
      symbol?: string;
      name?: string;
      gt_score?: number | null;
      holders?: {
        count?: number | null;
        distribution_percentage?: {
          top_10?: string | number | null;
        };
      };
      mint_authority?: string | null;
      freeze_authority?: string | null;
      is_honeypot?: boolean | null;
    };
  };
}

function toNum(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

function toNullableNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

function stripNetworkPrefix(id: string | undefined): string {
  if (!id) return '';
  return id.includes('_') ? id.slice(id.indexOf('_') + 1) : id;
}

function computePoolAgeHours(iso: string | null, nowMs: number): number | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return null;
  return Math.max(0, (nowMs - parsed) / 3_600_000);
}

export function normalizePoolsPayload(
  payload: GeckoPoolListPayload,
  nowMs = Date.now(),
): PoolRecord[] {
  const includedMap = new Map<string, GeckoIncludedItem>();
  for (const item of payload.included ?? []) {
    if (item?.id) includedMap.set(item.id, item);
  }

  const results: PoolRecord[] = [];
  for (const item of payload.data ?? []) {
    const attr = item.attributes;
    if (!attr) continue;
    const poolAddress = attr.address || stripNetworkPrefix(item.id);
    if (!poolAddress) continue;

    const baseId = item.relationships?.base_token?.data?.id ?? '';
    const quoteId = item.relationships?.quote_token?.data?.id ?? '';
    const dexId = item.relationships?.dex?.data?.id ?? 'solana-dex';

    const baseInc = includedMap.get(baseId);
    const quoteInc = includedMap.get(quoteId);
    const dexInc = includedMap.get(dexId);

    const nameParts = (attr.name ?? '').split('/').map((s) => s.trim());
    const baseSymbol = baseInc?.attributes?.symbol || nameParts[0] || 'TOKEN';
    const quoteSymbol = quoteInc?.attributes?.symbol || nameParts[1]?.split(' ')[0] || 'SOL';
    const baseName = baseInc?.attributes?.name || baseSymbol;
    const baseMint = baseInc?.attributes?.address || stripNetworkPrefix(baseId);
    const quoteMint = quoteInc?.attributes?.address || stripNetworkPrefix(quoteId);
    const dexName = dexInc?.attributes?.name || dexId;

    const defaults = inferDexDefaults(dexId);
    const apiFeePct = toNullableNum(attr.pool_fee_percentage);
    const defaultFeeBps =
      apiFeePct !== null && apiFeePct > 0 && apiFeePct <= 5
        ? Math.round(apiFeePct * 100)
        : defaults.feeBps;

    const tx24 = attr.transactions?.h24;
    const poolCreatedAt = attr.pool_created_at ?? null;

    results.push({
      poolAddress,
      name: attr.name || `${baseSymbol} / ${quoteSymbol}`,
      dexId,
      dexName,
      baseSymbol,
      baseName,
      baseMint,
      quoteSymbol,
      quoteMint,
      priceUsd: toNum(attr.base_token_price_usd, 0),
      reserveUsd: toNum(attr.reserve_in_usd, 0),
      fdvUsd: toNullableNum(attr.fdv_usd),
      marketCapUsd: toNullableNum(attr.market_cap_usd),
      volume24hUsd: toNum(attr.volume_usd?.h24, 0),
      volume1hUsd: toNum(attr.volume_usd?.h1, 0),
      priceChange1hPct: toNullableNum(attr.price_change_percentage?.h1),
      priceChange24hPct: toNullableNum(attr.price_change_percentage?.h24),
      buys24h: toNum(tx24?.buys, 0),
      sells24h: toNum(tx24?.sells, 0),
      buyers24h: toNum(tx24?.buyers, 0),
      sellers24h: toNum(tx24?.sellers, 0),
      poolCreatedAt,
      poolAgeHours: computePoolAgeHours(poolCreatedAt, nowMs),
      defaultFeeBps,
      defaultConcentration: defaults.concentration,
    });
  }

  return results;
}

export function normalizeTokenInfoPayload(
  payload: GeckoTokenInfoPayload,
): TokenInfoAudit | null {
  const attr = payload.data?.attributes;
  if (!attr) return null;
  const mintAddress = attr.address || stripNetworkPrefix(payload.data?.id);
  if (!mintAddress) return null;

  return {
    mintAddress,
    symbol: attr.symbol ?? null,
    name: attr.name ?? null,
    gtScore: toNullableNum(attr.gt_score),
    top10HolderPct: toNullableNum(attr.holders?.distribution_percentage?.top_10),
    holderCount: toNullableNum(attr.holders?.count),
    isMintableFlag:
      attr.mint_authority === undefined ? null : attr.mint_authority !== null,
    isFreezableFlag:
      attr.freeze_authority === undefined ? null : attr.freeze_authority !== null,
  };
}
