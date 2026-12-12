import { NextRequest } from "next/server";
import { getAuthenticatedWallet, unauthorised } from "@/lib/auth";
import { getCurrentEpoch, getEpochById } from "@/lib/epoch";
import { getWeeklyLeaderboard } from "@/lib/scoring";
import { VALID_DIVISIONS } from "@/config";

/**
 * GET /api/leaderboard/week?epoch=&division=&limit=50&offset=0
 * Auth required.
 *
 * Returns the weekly leaderboard (ranked desc by portfolio value) for the
 * given epoch and division.
 *
 * While the epoch is open the ranking is computed on demand from live prices;
 * once resolved it's served from the frozen result. Live results are cached
 * for WEEKLY_LB_CACHE_TTL seconds (0 = always rebuild fresh).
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

  const full = await getWeeklyLeaderboard(epochId, division);
  const entries = full.slice(offset, offset + limit);

  // Caller's own rank / score
  const mine = full.find(
    (e) => e.wallet.toLowerCase() === wallet.toLowerCase()
  );

  return Response.json({
    epochId,
    division,
    total: full.length,
    entries,
    myRank: mine?.rank ?? null,
    myScore: mine?.score ?? null,
  });
}
