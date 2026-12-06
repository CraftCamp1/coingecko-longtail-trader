export function formatUsdCompact(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  if (abs >= 1) return `${sign}$${abs.toFixed(2)}`;
  return `${sign}$${abs.toFixed(4)}`;
}

export function formatUsdExact(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: value >= 1 ? 2 : 3,
    maximumFractionDigits: value >= 1 ? 2 : 3,
  }).format(value);
}

export function formatTokenPrice(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '$0.00';
  if (price >= 1_000) return `$${price.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  if (price >= 1) return `$${price.toFixed(4)}`;
  if (price >= 0.01) return `$${price.toFixed(5)}`;
  if (price >= 0.0001) return `$${price.toFixed(6)}`;
  return `$${price.toExponential(3)}`;
}

export function formatPct(value: number | null | undefined, digits = 2, showPlus = false): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const prefix = showPlus && value > 0 ? '+' : '';
  return `${prefix}${value.toFixed(digits)}%`;
}

export function formatBps(bps: number): string {
  if (!Number.isFinite(bps)) return '—';
  if (bps >= 1000) return `${Math.round(bps).toLocaleString('en-US')} bps`;
  return `${bps.toFixed(1)} bps`;
}

export function shortenAddress(address: string, left = 4, right = 4): string {
  if (!address || address.length <= left + right + 3) return address;
  return `${address.slice(0, left)}…${address.slice(-right)}`;
}

export function formatAgeHours(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours)) return '—';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  if (hours < 48) return `${hours.toFixed(1)}h`;
  return `${Math.round(hours / 24)}d`;
}
