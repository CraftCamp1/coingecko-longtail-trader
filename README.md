# LongTail Desk — Solana Execution, Slippage & Liquidity Risk Simulator

**Live Demo:** https://craftcamp1.github.io/coingecko-longtail-trader/

Quantitative pre-trade execution simulator and on-chain risk gate for long-tail Solana DEX pools, **Powered by CoinGecko API**. Built for the **Superteam Earn CoinGecko Long-Tail Hackathon — Track 2 (Trading & Financial Markets)**.

## What It Solves

Long-tail Solana pools often display attractive spot prices while hiding severe constant-product price impact, wide round-trip execution drag, extreme realized drawdowns, wash-trade churn, or active SPL mint/freeze authorities. **LongTail Desk** turns live CoinGecko on-chain Solana market data and live Solana mainnet JSON-RPC mint checks into deterministic pre-trade execution math and a clear **`PASS` / `CAUTION` / `BLOCK`** risk gate:

- **Deterministic AMM Slippage & Price-Impact Curve (`$100` to `$50,000`):** Constant-product ($x \cdot y = k$) simulation calibrated from live pool USD reserves (`src/lib/executionMath.ts`), configurable pool fee (`bps`), BUY/SELL side, and curve depth concentration (`0.75x` to `2.5x` for CPMM/CLMM/DLMM pools).
- **Exact Analytical Max Safe Trade Size:** Closed-form inversion of the slippage budget equation ($S_{\max} = R_{\text{eff}}(\frac{1}{1-\tau} - \frac{1}{1-f})$) showing the largest order size that stays within your target slippage cap (`100` / `200` / `300` / `500 bps`).
- **Round-Trip Cost Breakdown:** Splits total entry + exit drag into Pool Fees, AMM Price Impact, and Depth-Estimated Spread in USD and bps, plus the exact break-even price move required.
- **OHLCV Realized Volatility & Max Drawdown (`15m` / `1h` / `4h`):** Computes log-return per-bar, 24h, and annualized realized volatility alongside intrabar peak-to-trough max drawdown (`src/lib/volatility.ts`).
- **Liquidity-to-Trade Ratio & Wash-Trade Anomaly Score (`0–100`):** Flags thin pools (`L/T < 5x` or `< 20x`), extreme 24h Volume/TVL turnover (`> 30x` / `> 60x`), repeat wallet churn, and one-sided buy/sell order flow (`src/lib/riskGate.ts`).
- **Mint / Freeze / Whale Risk Gate (`PASS` / `CAUTION` / `BLOCK`) & Execution Ticket Export:** Combines live Solana RPC checks with execution depth and volatility gates, exporting audit-ready **JSON** and **CSV** execution tickets (`src/lib/ticketExport.ts`).

## Screenshots

| Live Execution Desk & Slippage Curve | Pre-Trade Risk Gate & Round-Trip Breakdown | BONK $25K Order Simulation |
| --- | --- | --- |
| ![LongTail Desk Execution & Slippage Curve](docs/screenshots/01-execution-desk.png) | ![Pre-Trade Risk Gate & Microstructure](docs/screenshots/02-risk-gate-audit.png) | ![BONK $25K Order Size Simulation](docs/screenshots/03-bonk-large-order.png) |

## How CoinGecko API Is Used

CoinGecko's Solana on-chain API powers pool discovery, token lookup, OHLCV volatility history, and holder distribution in `src/lib/coingeckoApi.ts` and `src/lib/normalize.ts`, with `"Powered by CoinGecko API"` attribution in the header and footer:

- `GET /networks/solana/trending_pools?include=base_token,quote_token,dex&page=1` — loads active trending Solana DEX pools with reserves, 24h volume, and 24h buy/sell counts.
- `GET /networks/solana/new_pools?include=base_token,quote_token,dex&page=1` — surfaces newly created long-tail Solana pools where slippage and rug risk concentrate.
- `GET /networks/solana/pools/{pool_address}/ohlcv/{minute|hour}?aggregate={15|1|4}&limit={48|42}&currency=usd` — fetches live OHLCV candles for realized volatility and peak-to-trough max drawdown calculation.
- `GET /networks/solana/tokens/{mint_address}/info` — supplies GeckoTerminal trust metadata and fallback top-10 holder distribution when public Solana RPC throttles `getTokenLargestAccounts`.
- `GET /networks/solana/tokens/{mint_address}/pools?include=base_token,quote_token,dex&page=1` and `GET /search/pools?query={q}&network=solana&include=base_token,quote_token,dex` — resolves pasted SPL mint addresses or symbols (`BONK`, `JUP`, `WIF`) directly into the simulator.

**API Tier Routing (`$0` default + optional Analyst key):**
- **Public tier (default, `$0`, zero key required):** `https://api.geckoterminal.com/api/v2`
- **Demo tier:** `https://api.coingecko.com/api/v3/onchain` (`x-cg-demo-api-key`)
- **Analyst / Pro tier:** `https://pro-api.coingecko.com/api/v3/onchain` (`x-cg-pro-api-key`)

Configure build defaults via `.env.example` or at runtime in the in-app **API / RPC** modal (stored only in local browser `localStorage`).

## How Solana Is Used

Live read-only Solana mainnet JSON-RPC calls in `src/lib/solanaRpc.ts` run automatically for every inspected token mint (zero wallet signing, zero transactions, `$0` spend):

- **`getAccountInfo` (`encoding: "jsonParsed"`):** Reads live SPL Token / Token-2022 mint state directly from Solana mainnet (`VITE_SOLANA_RPC_URL`, defaulting to `https://solana-rpc.publicnode.com` with fallback to `https://api.mainnet-beta.solana.com`) to verify **Mint Authority**, **Freeze Authority**, decimals, and raw total supply. Any non-null Mint or Freeze authority triggers an immediate `BLOCK` verdict on the Pre-Trade Risk Gate.
- **`getTokenLargestAccounts`:** Queries the largest token holder accounts and computes exact `BigInt`-based Top-1 and Top-10 concentration percentages against live on-chain supply. When a free public RPC throttles or blocks `getTokenLargestAccounts`, LongTail Desk degrades cleanly to CoinGecko's `/tokens/{mint}/info` top-10 holder distribution and labels the active source badge explicitly (`Solana RPC` vs `CoinGecko API`).

## Local Development & Verification

Copy `.env.example` to `.env` if you want build-time overrides (optional; works with no API key out of the box):

```bash
cp .env.example .env
npm install
npm test             # Vitest unit suite (AMM math, OHLCV vol/DD, risk gate, CoinGecko API, Solana RPC)
npm run build        # Strict TypeScript check (tsc --noEmit) + Vite production build
npm run verify:live  # Live HTTP 200 verification against CoinGecko Solana API + Solana mainnet RPC
npm run dev          # Local development server
```

## Disclaimer

LongTail Desk provides deterministic execution models and on-chain risk metrics from public CoinGecko API and Solana RPC data for informational analysis only. It is not financial advice.
