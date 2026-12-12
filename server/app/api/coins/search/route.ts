import { NextRequest } from "next/server";
import { getAuthenticatedWallet, unauthorised } from "@/lib/auth";
import { searchCoins } from "@/lib/coingecko";
import type { CoinSearchFilters } from "@/types";

/**
 * GET /api/coins/search
 * Auth required.
 *
 * Query params:
 *   q           – name/symbol substring search
 *   trending    – "true" sort by 24h gain desc
 *   majors      – "true" only coins above MAJORS_MARKET_CAP_USD
 *   meme        – "true" only meme-token category
 *   volatile    – "true" only coins with abs(24h%) > threshold
 *   minMarketCap – override minimum market cap (USD)
 *   minLiquidity – override minimum 24h volume (USD)
 */
export async function GET(req: NextRequest) {
  const wallet = await getAuthenticatedWallet(req);
  if (!wallet) return unauthorised();

  const sp = req.nextUrl.searchParams;

  const filters: CoinSearchFilters = {
    query: sp.get("q") ?? undefined,
    trending: sp.get("trending") === "true",
    majors: sp.get("majors") === "true",
    meme: sp.get("meme") === "true",
    volatile: sp.get("volatile") === "true",
    minMarketCap: sp.has("minMarketCap")
      ? Number(sp.get("minMarketCap"))
      : undefined,
    minLiquidity: sp.has("minLiquidity")
      ? Number(sp.get("minLiquidity"))
      : undefined,
  };

  try {
    const coins = await searchCoins(filters);
    return Response.json({ coins, count: coins.length });
  } catch (err) {
    console.error("[coins/search]", err);
    return Response.json(
      { error: "Failed to fetch coins from CoinGecko" },
      { status: 502 }
    );
  }
}
