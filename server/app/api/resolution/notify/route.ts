import { NextRequest } from "next/server";
import { getRedis, keys } from "@/lib/redis";
import { config } from "@/config";

/**
 * POST /api/resolution/notify
 *
 * Receives a notification from the off-chain payout resolver
 * confirming that on-chain rewards were distributed.
 *
 * Body:
 *   epochId   – epoch that was resolved
 *   division  – division number
 *   txHash    – blockchain transaction hash
 *   merkleRoot – merkle root used for the payout tree
 *   payouts   – [{ wallet, rank, amount }]
 *
 * Stores the payout confirmation in Redis for audit purposes.
 */
export async function POST(req: NextRequest) {
  const secret = req.headers.get("x-resolution-secret");
  if (!secret || secret !== config.resolution.secret) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  let body: {
    epochId?: string;
    division?: number;
    txHash?: string;
    merkleRoot?: string;
    payouts?: Array<{ wallet: string; rank: number; amount: number }>;
  };

  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { epochId, division, txHash, merkleRoot, payouts } = body;

  if (!epochId || division === undefined || !txHash) {
    return Response.json(
      { error: "epochId, division, and txHash are required" },
      { status: 400 }
    );
  }

  const redis = getRedis();
  const notifyKey = `resolution:notify:${epochId}:${division}`;

  await redis.set(notifyKey, {
    epochId,
    division,
    txHash,
    merkleRoot: merkleRoot ?? null,
    payouts: payouts ?? [],
    receivedAt: Date.now(),
  });

  return Response.json({ message: "Notification recorded", epochId, division });
}
