import { NextRequest } from "next/server";
import { resolveEpoch } from "@/lib/resolution";
import { getEpochById, getCurrentEpoch, createNewEpoch } from "@/lib/epoch";
import { config } from "@/config";
import { getRedis } from "@/lib/redis";

/**
 * POST /api/resolution/trigger
 *
 * Admin / off-chain scheduler endpoint.
 * Requires header: X-Resolution-Secret matching RESOLUTION_SECRET env var.
 *
 * Body (optional):
 *   epochId – resolve a specific epoch; defaults to current epoch
 *
 * Steps:
 *  1. Validate secret
 *  2. Resolve epoch (score all lineups, write results, update leaderboards)
 *  3. Create next epoch automatically
 *  4. Return top-3 per division for off-chain payout processing
 */
export async function POST(req: NextRequest) {
  const secret = req.headers.get("x-resolution-secret");
  if (!secret || secret !== config.resolution.secret) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  let body: { epochId?: string } = {};
  try {
    body = await req.json();
  } catch {
    // body is optional
  }

  let epochId = body.epochId;
  if (!epochId) {
    const current = await getCurrentEpoch();
    epochId = current.id;
  }

  const epoch = await getEpochById(epochId);
  if (!epoch) {
    return Response.json({ error: "Epoch not found" }, { status: 404 });
  }
  if (epoch.state === "resolved") {
    return Response.json(
      { error: "Epoch already resolved" },
      { status: 409 }
    );
  }

  try {
    const result = await resolveEpoch(epochId);

    // Auto-create next epoch
    const nextEpoch = await createNewEpoch(new Date(epoch.resolutionAt + 1000));

    return Response.json({
      message: "Epoch resolved",
      result,
      nextEpoch: {
        id: nextEpoch.id,
        openAt: nextEpoch.openAt,
        closeAt: nextEpoch.closeAt,
        resolutionAt: nextEpoch.resolutionAt,
      },
    });
  } catch (err) {
    console.error("[resolution/trigger]", err);
    return Response.json(
      { error: "Resolution failed", details: String(err) },
      { status: 500 }
    );
  }
}
