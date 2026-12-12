import { NextRequest } from "next/server";
import { getRedis, keys } from "@/lib/redis";
import { getAuthenticatedWallet, unauthorised } from "@/lib/auth";
import { getCurrentEpoch, getEpochById } from "@/lib/epoch";
import { config, VALID_DIVISIONS } from "@/config";
import type { LeaderboardEntry } from "@/types";

/**
 * GET /api/leaderboard/week?epoch=&division=&limit=50&offset=0
 * Auth required.
 *
 * Returns the weekly leaderboard (ranked desc by end_dollars)
 * for the given epoch and division.
 * Results are served from Redis sorted set — no extra caching needed.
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

  let epochId = sp.get("epoch");
  if (!epochId) {
    const epoch = await getCurrentEpoch();
    epochId = epoch.id;
  } else {
    const epoch = await getEpochById(epochId);
    if (!epoch) return Response.json({ error: "Epoch not found" }, { status: 404 });
  }

  const redis = getRedis();
  const lbKey = keys.lbWeek(epochId, division);

  // zrevrange with scores, offset-based pagination
  const rawEntries = await redis.zrange(lbKey, offset, offset + limit - 1, {
    rev: true,
    withScores: true,
  });

  if (!rawEntries || rawEntries.length === 0) {
    return Response.json({ epochId, division, entries: [], total: 0 });
  }

  // Enrich with usernames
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

  // Caller's own rank
  const myRank = await redis.zrevrank(lbKey, wallet);
  const myScore = await redis.zscore(lbKey, wallet);

  return Response.json({
    epochId,
    division,
    total,
    entries,
    myRank: myRank !== null ? myRank + 1 : null,
    myScore: myScore !== null ? Number(myScore) : null,
  });
}
