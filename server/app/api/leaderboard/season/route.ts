import { NextRequest } from "next/server";
import { getRedis, keys } from "@/lib/redis";
import { getAuthenticatedWallet, unauthorised } from "@/lib/auth";
import { getCurrentEpoch, seasonForEpoch } from "@/lib/epoch";
import { VALID_DIVISIONS } from "@/config";
import type { LeaderboardEntry } from "@/types";

/**
 * GET /api/leaderboard/season?season=&division=&limit=50&offset=0
 * Auth required.
 *
 * Returns the season-long leaderboard for a division.
 * Season scores accumulate across every epoch that resolves within that
 * season (the year it resolves). Defaults to the current season.
 * A season's leaderboard starts empty, so a new season resets automatically.
 */
export async function GET(req: NextRequest) {
  const wallet = await getAuthenticatedWallet(req);
  if (!wallet) return unauthorised();

  const sp = req.nextUrl.searchParams;
  const division = Number(sp.get("division") ?? 0);
  if (!VALID_DIVISIONS.includes(division as 0 | 1 | 2)) {
    return Response.json({ error: "Invalid division" }, { status: 400 });
  }

  const limit = Math.min(Number(sp.get("limit") ?? 50), 100);
  const offset = Number(sp.get("offset") ?? 0);

  let season = sp.get("season");
  if (!season) {
    const epoch = await getCurrentEpoch();
    season = seasonForEpoch(epoch);
  }

  const redis = getRedis();
  const lbKey = keys.lbSeason(season, division);

  const rawEntries = await redis.zrange(lbKey, offset, offset + limit - 1, {
    rev: true,
    withScores: true,
  });

  if (!rawEntries || rawEntries.length === 0) {
    return Response.json({ season, division, entries: [], total: 0 });
  }

  const entries: LeaderboardEntry[] = [];
  for (let i = 0; i < rawEntries.length; i += 2) {
    const member = rawEntries[i] as string;
    const score = Number(rawEntries[i + 1]);
    const username = await redis.hget<string>(keys.user(member), "username");
    entries.push({
      rank: offset + entries.length + 1,
      wallet: member,
      username: username || null,
      score,
    });
  }

  const total = await redis.zcard(lbKey);

  const myRank = await redis.zrevrank(lbKey, wallet);
  const myScore = await redis.zscore(lbKey, wallet);

  return Response.json({
    season,
    division,
    total,
    entries,
    myRank: myRank !== null ? myRank + 1 : null,
    myScore: myScore !== null ? Number(myScore) : null,
  });
}
