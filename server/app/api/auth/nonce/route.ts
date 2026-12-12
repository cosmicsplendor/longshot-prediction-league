import { NextRequest } from "next/server";
import { getRedis, keys } from "@/lib/redis";
import { config } from "@/config";
import { randomBytes } from "crypto";

/**
 * GET /api/auth/nonce?wallet=0x...
 *
 * Issues a fresh nonce for the wallet. The client uses it to build a
 * deterministic sign message, signs with their wallet, then calls
 * POST /api/auth/verify.
 *
 * The nonce is stored in Redis with a short TTL to prevent replay attacks.
 */
export async function GET(req: NextRequest) {
  const wallet = req.nextUrl.searchParams.get("wallet")?.toLowerCase();

  if (!wallet || !/^0x[0-9a-f]{40}$/i.test(wallet)) {
    return Response.json(
      { error: "Missing or invalid wallet address" },
      { status: 400 }
    );
  }

  const nonce = randomBytes(16).toString("hex");
  const redis = getRedis();

  await redis.set(keys.nonce(wallet), nonce, {
    ex: config.nonce.ttlSeconds,
  });

  return Response.json({ wallet, nonce });
}
