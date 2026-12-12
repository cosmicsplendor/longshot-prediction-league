import { getCoinPrices, getCoinDetails } from "@/lib/coingecko";
import { getRedis, keys } from "@/lib/redis";
import { getEpochById, seasonForEpoch } from "@/lib/epoch";
import { config } from "@/config";
import type { LeaderboardEntry, Lineup, PickPosition, PortfolioView } from "@/types";

/**
 * Calculates live portfolio value for a locked lineup.
 *
 * Formula:
 *   allocation = budget / numPicks
 *   units       = allocation / entryPrice
 *   currentVal  = units * currentPrice
 */
export async function scoreLineup(
  lineup: Lineup
): Promise<{ positions: PickPosition[]; currentDollars: number }> {
  const coinIds = lineup.picks;
  const currentPrices = await getCoinPrices(coinIds);
  const coinDetails = await getCoinDetails(coinIds);

  const allocation =
    config.lineup.virtualBudget / lineup.picks.length;

  const positions: PickPosition[] = lineup.picks.map((coinId) => {
    const entryPrice =
      lineup.entryPrices.find((e) => e.coinId === coinId)?.price ?? 0;
    const currentPrice = currentPrices[coinId] ?? entryPrice;
    const units = entryPrice > 0 ? allocation / entryPrice : 0;
    const currentValue = units * currentPrice;
    const returnPct =
      entryPrice > 0 ? ((currentPrice - entryPrice) / entryPrice) * 100 : 0;

    return {
      coinId,
      symbol: coinDetails[coinId]?.symbol ?? coinId.toUpperCase(),
      name: coinDetails[coinId]?.name ?? coinId,
      entryPrice,
      currentPrice,
      allocation,
      currentValue,
      returnPct,
    };
  });

  const currentDollars = positions.reduce((s, p) => s + p.currentValue, 0);
  return { positions, currentDollars };
}

/**
 * Builds the full portfolio view for a wallet in a given epoch+division.
 */
export async function buildPortfolioView(
  wallet: string,
  epochId: string,
  division: number
): Promise<PortfolioView | null> {
  const redis = getRedis();

  const lineupRaw = await redis.hgetall(keys.lineup(epochId, division, wallet));
  if (!lineupRaw || Object.keys(lineupRaw).length === 0) return null;

  const lineup: Lineup = {
    wallet,
    epochId,
    division,
    picks: JSON.parse(lineupRaw.picks as string),
    lockTs: Number(lineupRaw.lockTs),
    hash: lineupRaw.hash as string,
    entryPrices: JSON.parse(lineupRaw.entryPrices as string),
  };

  const { positions, currentDollars } = await scoreLineup(lineup);

  // Weekly rank — computed live while the epoch is open, frozen once resolved.
  const weeklyBoard = await getWeeklyLeaderboard(epochId, division);
  const myEntry = weeklyBoard.find(
    (e) => e.wallet.toLowerCase() === wallet.toLowerCase()
  );
  const weekRank = myEntry?.rank ?? null;

  // Season score — accumulated within this epoch's season (the year it resolves)
  const epoch = await getEpochById(epochId);
  const season = epoch
    ? seasonForEpoch(epoch)
    : String(new Date().getUTCFullYear());
  const seasonScore =
    (await redis.zscore(keys.lbSeason(season, division), wallet.toLowerCase())) ?? 0;

  return {
    wallet,
    epochId,
    division,
    picks: positions,
    startDollars: config.lineup.virtualBudget,
    currentDollars,
    returnPct:
      ((currentDollars - config.lineup.virtualBudget) /
        config.lineup.virtualBudget) *
      100,
    weekRank,
    seasonScore: Number(seasonScore),
  };
}

/**
 * Returns the weekly leaderboard for an epoch + division.
 *
 * - Resolved epochs: the ranking is frozen, so it's read from the sorted set
 *   written by resolution (lb:week:{epoch}:{div}).
 * - Open / locked epochs: computed on demand by live-scoring every locked
 *   lineup in entries:{epoch}:{div}.
 *
 * Live results are cached in Redis for `config.cache.weeklyLbTtl` seconds.
 * Setting that TTL to 0 disables caching entirely — every call rebuilds fresh
 * data from scratch (useful for demos).
 */
export async function getWeeklyLeaderboard(
  epochId: string,
  division: number
): Promise<LeaderboardEntry[]> {
  const redis = getRedis();

  // Resolved epochs use the frozen ranking produced at resolution time.
  const epoch = await getEpochById(epochId);
  if (epoch?.state === "resolved") {
    const raw = await redis.zrange(keys.lbWeek(epochId, division), 0, -1, {
      rev: true,
      withScores: true,
    });
    const frozen: LeaderboardEntry[] = [];
    for (let i = 0; i < raw.length; i += 2) {
      const member = raw[i] as string;
      const username = await redis.hget<string>(keys.user(member), "username");
      frozen.push({
        rank: frozen.length + 1,
        wallet: member,
        username: username || null,
        score: Number(raw[i + 1]),
      });
    }
    return frozen;
  }

  const ttl = config.cache.weeklyLbTtl;
  const cacheKey = keys.lbWeekCache(epochId, division);
  const cachingEnabled = ttl > 0;

  // TTL > 0 → serve cached copy when present. TTL = 0 → always rebuild.
  if (cachingEnabled) {
    const cached = await redis.get<LeaderboardEntry[]>(cacheKey);
    if (cached) return cached;
  }

  // Score every wallet that locked a lineup this epoch + division.
  const wallets = await redis.smembers(keys.entries(epochId, division));
  const scored: Array<{ wallet: string; score: number }> = [];

  for (const wallet of wallets) {
    const lineupRaw = await redis.hgetall(keys.lineup(epochId, division, wallet));
    if (!lineupRaw || Object.keys(lineupRaw).length === 0) continue;

    const lineup: Lineup = {
      wallet,
      epochId,
      division,
      picks: JSON.parse(lineupRaw.picks as string),
      lockTs: Number(lineupRaw.lockTs),
      hash: lineupRaw.hash as string,
      entryPrices: JSON.parse(lineupRaw.entryPrices as string),
    };

    const { currentDollars } = await scoreLineup(lineup);
    scored.push({ wallet, score: currentDollars });
  }

  scored.sort((a, b) => b.score - a.score);

  const entries: LeaderboardEntry[] = [];
  for (let i = 0; i < scored.length; i++) {
    const username = await redis.hget<string>(
      keys.user(scored[i].wallet),
      "username"
    );
    entries.push({
      rank: i + 1,
      wallet: scored[i].wallet,
      username: username || null,
      score: scored[i].score,
    });
  }

  if (cachingEnabled) {
    await redis.set(cacheKey, entries, { ex: ttl });
  } else {
    // Caching disabled — drop any previously cached copy so it can't go stale.
    await redis.del(cacheKey);
  }

  return entries;
}
