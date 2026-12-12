import { NextRequest } from "next/server";
import { getRedis, keys } from "@/lib/redis";
import { getAuthenticatedWallet, unauthorised } from "@/lib/auth";
import { getCurrentEpoch } from "@/lib/epoch";
import { VALID_DIVISIONS } from "@/config";
import type { Payment } from "@/types";

/**
 * GET /api/payment/status?division=
 * Auth required.
 *
 * Returns the payment status for the authenticated wallet in the
 * current epoch for the given division.
 */
export async function GET(req: NextRequest) {
  const wallet = await getAuthenticatedWallet(req);
  if (!wallet) return unauthorised();

  const sp = req.nextUrl.searchParams;
  const division = Number(sp.get("division") ?? 0);
  if (!VALID_DIVISIONS.includes(division as 0 | 1 | 2)) {
    return Response.json({ error: "Invalid division" }, { status: 400 });
  }

  const epoch = await getCurrentEpoch();
  const redis = getRedis();
  const raw = await redis.hgetall(keys.payment(epoch.id, division, wallet));

  if (!raw || Object.keys(raw).length === 0) {
    return Response.json({
      wallet,
      epochId: epoch.id,
      division,
      status: "not_found",
    });
  }

  const payment: Payment = {
    wallet,
    epochId: epoch.id,
    division,
    status: raw.status as Payment["status"],
    proofRef: (raw.proofRef as string) || null,
    lockedAt: Number(raw.lockedAt),
    lockExpiresAt: Number(raw.lockExpiresAt),
  };

  return Response.json(payment);
}
