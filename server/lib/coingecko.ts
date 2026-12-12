import { config } from "@/config";
import { getRedis, keys } from "@/lib/redis";
import type { CoinResult, CoinSearchFilters } from "@/types";

// IDs / name substrings known to be wrapped tokens (best-effort list).
// CoinGecko also has a "wrapped-tokens" category which we query.
const WRAPPED_PATTERNS = [
  /^w[a-z]+$/, // wbtc, weth, wsol, wavax …
  /wrapped/i,
  /^st[a-z]+$/, // steth, stmatic … (liquid staking, often wraps)
  /^(cb|r|b|e|ren)[a-z]{2,}$/i, // cbbtc, reth, bbtc, ebtc, renbtc
];

const WRAPPED_CATEGORIES = new Set(["wrapped-tokens", "liquid-staking-tokens"]);

function isWrapped(coin: RawCGCoin): boolean {
  if (WRAPPED_PATTERNS.some((re) => re.test(coin.id) || re.test(coin.symbol)))
    return true;
  if (
    coin.categories?.some((c: string) =>
      WRAPPED_CATEGORIES.has(c.toLowerCase())
    )
  )
    return true;
  return false;
}

// ─── CoinGecko raw types ──────────────────────────────────────────────────────

interface RawCGCoin {
  id: string;
  symbol: string;
  name: string;
  image: string;
  current_price: number;
  market_cap: number;
  market_cap_rank: number | null;
  total_volume: number;
  price_change_percentage_24h: number;
  categories?: string[];
}

function mapCoin(c: RawCGCoin): CoinResult {
  return {
    id: c.id,
    symbol: c.symbol.toUpperCase(),
    name: c.name,
    image: c.image,
    currentPrice: c.current_price ?? 0,
    marketCap: c.market_cap ?? 0,
    marketCapRank: c.market_cap_rank,
    totalVolume: c.total_volume ?? 0,
    priceChangePercent24h: c.price_change_percentage_24h ?? 0,
    categories: c.categories,
  };
}

// ─── HTTP helper ──────────────────────────────────────────────────────────────

async function cgFetch<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const url = new URL(`${config.coingecko.baseUrl}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (config.coingecko.apiKey) {
    // Pro API uses x-cg-pro-api-key; free demo uses x-cg-demo-api-key
    headers["x-cg-pro-api-key"] = config.coingecko.apiKey;
  }

  const res = await fetch(url.toString(), {
    headers,
    next: { revalidate: 0 }, // no Next.js data cache — we handle caching ourselves
  });

  if (!res.ok) {
    throw new Error(`CoinGecko ${res.status}: ${await res.text()}`);
  }
  return res.json() as Promise<T>;
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Searches coins applying the requested filters.
 * Results are cached in Redis for `config.cache.coinSearchTtl` seconds.
 */
export async function searchCoins(filters: CoinSearchFilters): Promise<CoinResult[]> {
  const redis = getRedis();

  // Build a stable cache key from filters
  const cacheKey = JSON.stringify({
    q: filters.query ?? "",
    trending: !!filters.trending,
    majors: !!filters.majors,
    meme: !!filters.meme,
    volatile: !!filters.volatile,
    minMcap: filters.minMarketCap ?? config.filters.minMarketCapUsd,
    minLiq: filters.minLiquidity ?? config.filters.minLiquidityUsd,
  });
  const rKey = keys.coinSearch(
    Buffer.from(cacheKey).toString("base64url").slice(0, 64)
  );

  const cached = await redis.get<CoinResult[]>(rKey);
  if (cached) return cached;

  // Build CoinGecko query params
  const params: Record<string, string> = {
    vs_currency: "usd",
    per_page: "250",
    page: "1",
    sparkline: "false",
    locale: "en",
    price_change_percentage: "24h",
  };

  if (filters.trending) {
    params.order = "price_change_percentage_24h_desc";
  } else {
    params.order = "market_cap_desc";
  }

  // Category filter (CoinGecko supports one category per request)
  if (filters.meme) params.category = "meme-token";

  let coins = await cgFetch<RawCGCoin[]>("/coins/markets", params);

  // ── Apply filters ──────────────────────────────────────────────────────────

  const minMcap = filters.minMarketCap ?? config.filters.minMarketCapUsd;
  const minLiq = filters.minLiquidity ?? config.filters.minLiquidityUsd;

  coins = coins.filter((c) => {
    // Hard floors
    if ((c.market_cap ?? 0) < minMcap) return false;
    if ((c.total_volume ?? 0) < minLiq) return false;

    // Exclude wrapped tokens
    if (isWrapped(c)) return false;

    // Majors filter
    if (filters.majors && (c.market_cap ?? 0) < config.filters.majorsMarketCapUsd)
      return false;

    // Volatile filter
    if (
      filters.volatile &&
      Math.abs(c.price_change_percentage_24h ?? 0) <
        config.filters.volatileChangeThreshold
    )
      return false;

    // Name / symbol search
    if (filters.query) {
      const q = filters.query.toLowerCase();
      if (
        !c.id.includes(q) &&
        !c.symbol.toLowerCase().includes(q) &&
        !c.name.toLowerCase().includes(q)
      )
        return false;
    }

    return true;
  });

  const result = coins.map(mapCoin);

  await redis.set(rKey, result, { ex: config.cache.coinSearchTtl });
  return result;
}

/**
 * Fetches current prices for a list of coin IDs.
 * Each price is cached individually.
 */
export async function getCoinPrices(
  coinIds: string[]
): Promise<Record<string, number>> {
  const redis = getRedis();
  const prices: Record<string, number> = {};
  const toFetch: string[] = [];

  // Check cache first
  for (const id of coinIds) {
    const cached = await redis.get<number>(keys.coinPrice(id));
    if (cached !== null) {
      prices[id] = cached;
    } else {
      toFetch.push(id);
    }
  }

  if (toFetch.length > 0) {
    const data = await cgFetch<Record<string, { usd: number }>>(
      "/simple/price",
      {
        ids: toFetch.join(","),
        vs_currencies: "usd",
      }
    );

    for (const [id, val] of Object.entries(data)) {
      prices[id] = val.usd;
      await redis.set(keys.coinPrice(id), val.usd, {
        ex: config.cache.priceTtl,
      });
    }
  }

  return prices;
}

/**
 * Fetches metadata for specific coins (used to enrich portfolio views).
 */
export async function getCoinDetails(
  coinIds: string[]
): Promise<Record<string, Pick<CoinResult, "name" | "symbol" | "image">>> {
  const data = await cgFetch<RawCGCoin[]>("/coins/markets", {
    vs_currency: "usd",
    ids: coinIds.join(","),
    per_page: "50",
    page: "1",
    sparkline: "false",
  });

  return Object.fromEntries(
    data.map((c) => [c.id, { name: c.name, symbol: c.symbol.toUpperCase(), image: c.image }])
  );
}
