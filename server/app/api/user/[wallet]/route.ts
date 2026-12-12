import { NextRequest } from "next/server";
import { getRedis, keys } from "@/lib/redis";
import { getAuthenticatedWallet, unauthorised } from "@/lib/auth";
import type { UserProfile } from "@/types";

/**
 * GET /api/user/[wallet]
 * Returns the public profile for any wallet address.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: { wallet: string } }
) {
  const wallet = params.wallet.toLowerCase();
  if (!/^0x[0-9a-f]{40}$/i.test(wallet)) {
    return Response.json({ error: "Invalid wallet address" }, { status: 400 });
  }

  const redis = getRedis();
  const raw = await redis.hgetall(keys.user(wallet));

  if (!raw || Object.keys(raw).length === 0) {
    return Response.json({ error: "User not found" }, { status: 404 });
  }

  const profile: UserProfile = {
    wallet: raw.wallet as string,
    username: (raw.username as string) || null,
    createdAt: Number(raw.createdAt),
  };

  return Response.json(profile);
}
