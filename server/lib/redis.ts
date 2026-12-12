import { Redis } from "@upstash/redis";
import { config } from "@/config";

// Singleton Redis client — safe in Next.js serverless
let _redis: Redis | null = null;

export function getRedis(): Redis {
  if (!_redis) {
    _redis = new Redis({
      url: config.redis.url,
      token: config.redis.token,
    });
  }
  return _redis;
}

// ─── Key builders ─────────────────────────────────────────────────────────────
// Centralising all key patterns here makes refactors easy and prevents typos.

export const keys = {
  nonce: (wallet: string) => `nonce:${wallet.toLowerCase()}`,

  user: (wallet: string) => `user:${wallet.toLowerCase()}`,
  usernameIndex: (username: string) => `username:${username.toLowerCase()}`,

  epoch: (id: string) => `epoch:${id}`,
  epochCurrent: () => "epoch:current",

  lineup: (epochId: string, division: number, wallet: string) =>
    `lineup:${epochId}:${division}:${wallet.toLowerCase()}`,

  entries: (epochId: string, division: number) =>
    `entries:${epochId}:${division}`,

  payment: (epochId: string, division: number, wallet: string) =>
    `payment:${epochId}:${division}:${wallet.toLowerCase()}`,

  result: (epochId: string, division: number, wallet: string) =>
    `result:${epochId}:${division}:${wallet.toLowerCase()}`,

  lbWeek: (epochId: string, division: number) =>
    `lb:week:${epochId}:${division}`,

  lbWeekCache: (epochId: string, division: number) =>
    `lb:cache:week:${epochId}:${division}`,

  lbSeason: (season: string | number, division: number) =>
    `lb:season:${season}:${division}`,

  coinSearch: (cacheKey: string) => `coins:search:${cacheKey}`,

  coinPrice: (coinId: string) => `coins:price:${coinId}`,
};
