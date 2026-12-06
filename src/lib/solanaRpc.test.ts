import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearSolanaRpcCache,
  computeTopHolderConcentration,
  fetchSolanaMintAudit,
} from './solanaRpc';

describe('solanaRpc', () => {
  beforeEach(() => {
    clearSolanaRpcCache();
  });

  it('computes exact BigInt top-10 and top-1 holder share from supply and largest accounts', () => {
    const res = computeTopHolderConcentration('1000000000000', 6, [
      { address: 'Whale1', amount: '250000000000', uiAmount: 250_000 },
      { address: 'Whale2', amount: '150000000000', uiAmount: 150_000 },
      { address: 'Whale3', amount: '50000000000', uiAmount: 50_000 },
    ]);

    expect(res.top1Pct).toBeCloseTo(25.0, 4);
    expect(res.top10Pct).toBeCloseTo(45.0, 4);
    expect(res.topHolders).toHaveLength(3);
  });

  it('fetches live mint authorities and largest accounts via Solana JSON-RPC', async () => {
    const mockFetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { method: string };
      if (body.method === 'getAccountInfo') {
        return new Response(
          JSON.stringify({
            result: {
              value: {
                data: {
                  parsed: {
                    info: {
                      mintAuthority: null,
                      freezeAuthority: 'FreezeAuthXYZ',
                      decimals: 6,
                      supply: '10000000000',
                    },
                  },
                },
              },
            },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          result: {
            value: [
              { address: 'AcctA', amount: '2000000000', uiAmount: 2000 },
              { address: 'AcctB', amount: '1000000000', uiAmount: 1000 },
            ],
          },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const audit = await fetchSolanaMintAudit('MintXYZ', 'https://custom-rpc.example', {
      fetchImpl: mockFetch,
      allowFallbackRpc: false,
    });

    expect(audit.accountSource).toBe('solana-rpc');
    expect(audit.mintAuthority).toBeNull();
    expect(audit.freezeAuthority).toBe('FreezeAuthXYZ');
    expect(audit.largestAccountsStatus).toBe('solana-rpc');
    expect(audit.rpcTop10Pct).toBeCloseTo(30.0, 3);
    expect(audit.rpcTop1Pct).toBeCloseTo(20.0, 3);
  });

  it('degrades cleanly when public RPC rate-limits getTokenLargestAccounts', async () => {
    const mockFetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { method: string };
      if (body.method === 'getAccountInfo') {
        return new Response(
          JSON.stringify({
            result: {
              value: {
                data: {
                  parsed: {
                    info: {
                      mintAuthority: null,
                      freezeAuthority: null,
                      decimals: 6,
                      supply: '1000000000',
                    },
                  },
                },
              },
            },
          }),
          { status: 200 },
        );
      }
      return new Response('Too many requests', { status: 429 });
    }) as unknown as typeof fetch;

    const audit = await fetchSolanaMintAudit('MintRateLimit', 'https://rpc.example', {
      fetchImpl: mockFetch,
      allowFallbackRpc: false,
    });

    expect(audit.accountSource).toBe('solana-rpc');
    expect(audit.largestAccountsStatus).toBe('rate-limited');
    expect(audit.rpcTop10Pct).toBeNull();
  });
});
