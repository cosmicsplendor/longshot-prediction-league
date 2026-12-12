import { getCoinPrices, getCoinDetails } from "@/lib/coingecko";
import { getRedis, keys } from "@/lib/redis";
import { config } from "@/config";
import type { Lineup, PickPosition, PortfolioView } from "@/types";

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

  // Weekly rank from sorted set
  const weekScore = await redis.zscore(keys.lbWeek(epochId, division), wallet.toLowerCase());
  let weekRank: number | null = null;
  if (weekScore !== null) {
    // zrevrank = 0-indexed rank from highest to lowest
    const rank = await redis.zrevrank(keys.lbWeek(epochId, division), wallet.toLowerCase());
    weekRank = rank !== null ? rank + 1 : null;
  }

  // Season score
  const seasonScore =
    (await redis.zscore(keys.lbSeason(division), wallet.toLowerCase())) ?? 0;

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
