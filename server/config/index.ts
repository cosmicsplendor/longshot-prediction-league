export const config = {
  redis: {
    url: process.env.UPSTASH_REDIS_REST_URL!,
    token: process.env.UPSTASH_REDIS_REST_TOKEN!,
  },

  jwt: {
    secret: process.env.JWT_SECRET!,
    expiry: "7d",
  },

  coingecko: {
    baseUrl:
      process.env.COINGECKO_BASE_URL ?? "https://api.coingecko.com/api/v3",
    apiKey: process.env.COINGECKO_API_KEY ?? "",
  },

  resolution: {
    secret: process.env.RESOLUTION_SECRET!,
    // Day of week to resolve: 6 = Saturday (0=Sunday)
    resolutionDayOfWeek: 6,
    // Hour UTC at which resolution happens
    resolutionHourUTC: 20,
    // Lineup locks 24h before resolution
    lockoutHoursBeforeResolution: 24,
  },

  divisions: {
    0: { cost: 0, handout: 10, label: "Free" },
    1: { cost: Number(process.env.DIVISION_1_COST_USD ?? 10), handout: 100, label: "Bronze" },
    2: { cost: Number(process.env.DIVISION_2_COST_USD ?? 100), handout: 1000, label: "Gold" },
  } as Record<number, { cost: number; handout: number; label: string }>,

  filters: {
    minMarketCapUsd: Number(process.env.MIN_MARKET_CAP_USD ?? 10_000_000),
    minLiquidityUsd: Number(process.env.MIN_LIQUIDITY_USD ?? 100_000),
    majorsMarketCapUsd: Number(process.env.MAJORS_MARKET_CAP_USD ?? 1_000_000_000),
    volatileChangeThreshold: Number(process.env.VOLATILE_CHANGE_THRESHOLD ?? 10),
  },

  cache: {
    coinSearchTtl: Number(process.env.COIN_SEARCH_CACHE_TTL ?? 120),
    weeklyLbTtl: Number(process.env.WEEKLY_LB_CACHE_TTL ?? 30),
    seasonLbTtl: Number(process.env.SEASON_LB_CACHE_TTL ?? 60),
    priceTtl: Number(process.env.PRICE_CACHE_TTL ?? 60),
  },

  lineup: {
    minPicks: 5,
    maxPicks: 10,
    virtualBudget: 100, // virtual dollars per lineup
  },

  nonce: {
    ttlSeconds: 600, // 10 minutes
  },
} as const;

export type DivisionId = keyof typeof config.divisions;
export const VALID_DIVISIONS = [0, 1, 2] as const;
