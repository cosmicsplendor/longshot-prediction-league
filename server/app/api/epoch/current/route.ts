import { NextRequest } from "next/server";
import { getCurrentEpoch } from "@/lib/epoch";

/**
 * GET /api/epoch/current
 * Public endpoint — returns the active epoch's metadata.
 */
export async function GET(_req: NextRequest) {
  try {
    const epoch = await getCurrentEpoch();
    return Response.json(epoch);
  } catch (err) {
    console.error("[epoch/current]", err);
    return Response.json({ error: "Failed to load epoch" }, { status: 500 });
  }
}
