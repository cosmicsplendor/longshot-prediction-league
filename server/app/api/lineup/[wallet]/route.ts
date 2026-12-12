import { NextRequest } from "next/server";
import { getRedis, keys } from "@/lib/redis";
import { getAuthenticatedWallet, unauthorised } from "@/lib/auth";
import { getCurrentEpoch, getEpochById } from "@/lib/epoch";
import { VALID_DIVISIONS } from "@/config";
import type { Lineup } from "@/types";

/**
 * GET /api/lineup/[wallet]?epoch=&division=
 * Auth required.
 *
 * Returns the locked lineup for a wallet.
 * Defaults to current epoch if `epoch` not provided.
 * Defaults to division 0 if `division` not provided.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: { wallet: string } }
) {
  const authWallet = await getAuthenticatedWallet(req);
  if (!authWallet) return unauthorised();

  const wallet = params.wallet.toLowerCase();
  if (!/^0x[0-9a-f]{40}$/i.test(wallet)) {
    return Response.json({ error: "Invalid wallet address" }, { status: 400 });
  }

  const sp = req.nextUrl.searchParams;
  const division = Number(sp.get("division") ?? 0);
  if (!VALID_DIVISIONS.includes(division as 0 | 1 | 2)) {
    return Response.json({ error: "Invalid division" }, { status: 400 });
  }

  let epochId = sp.get("epoch");
  let epoch;
  if (epochId) {
    epoch = await getEpochById(epochId);
    if (!epoch) return Response.json({ error: "Epoch not found" }, { status: 404 });
  } else {
    epoch = await getCurrentEpoch();
    epochId = epoch.id;
  }

  const redis = getRedis();
  const raw = await redis.hgetall(keys.lineup(epochId, division, wallet));

  if (!raw || Object.keys(raw).length === 0) {
    return Response.json(
      { error: "No lineup found for this wallet/epoch/division" },
      { status: 404 }
    );
  }

  const lineup: Lineup = {
    wallet,
    epochId,
    division,
    picks: JSON.parse(raw.picks as string),
    lockTs: Number(raw.lockTs),
    hash: raw.hash as string,
    entryPrices: JSON.parse(raw.entryPrices as string),
  };

  return Response.json(lineup);
}
