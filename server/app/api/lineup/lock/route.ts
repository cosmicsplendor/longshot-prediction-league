import { NextRequest } from "next/server";
import { getRedis, keys } from "@/lib/redis";
import { getAuthenticatedWallet, unauthorised } from "@/lib/auth";
import { getCurrentEpoch } from "@/lib/epoch";
import { getCoinPrices } from "@/lib/coingecko";
import { config, VALID_DIVISIONS } from "@/config";
import { createHash } from "crypto";
import type { Lineup, Payment } from "@/types";

/**
 * POST /api/lineup/lock
 * Auth required.
 *
 * Body:
 *   picks    – string[]  (5–10 CoinGecko coin IDs)
 *   division – 0 | 1 | 2
 *
 * Rules enforced:
 *  - Epoch must be in "open" state
 *  - 5–10 picks
 *  - Division 1/2 require a confirmed payment for this epoch
 *  - If payment.lockExpiresAt < epoch.resolutionAt → prompt lock extension
 *    (client must POST with { extendLock: true } to override)
 *  - Cannot re-lock once a lineup is set for this epoch+division
 */
export async function POST(req: NextRequest) {
  const wallet = await getAuthenticatedWallet(req);
  if (!wallet) return unauthorised();

  let body: {
    picks?: string[];
    division?: number;
    extendLock?: boolean;
  };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const division = Number(body.division ?? 0);
  if (!VALID_DIVISIONS.includes(division as 0 | 1 | 2)) {
    return Response.json(
      { error: `Division must be one of ${VALID_DIVISIONS.join(", ")}` },
      { status: 400 }
    );
  }

  const picks = body.picks;
  if (
    !Array.isArray(picks) ||
    picks.length < config.lineup.minPicks ||
    picks.length > config.lineup.maxPicks
  ) {
    return Response.json(
      {
        error: `picks must be an array of ${config.lineup.minPicks}–${config.lineup.maxPicks} coin IDs`,
      },
      { status: 400 }
    );
  }

  // Deduplicate picks
  const uniquePicks = Array.from(new Set(picks.map((p) => p.toLowerCase().trim())));
  if (uniquePicks.length !== picks.length) {
    return Response.json({ error: "Duplicate picks are not allowed" }, { status: 400 });
  }

  const epoch = await getCurrentEpoch();

  if (epoch.state !== "open") {
    return Response.json(
      { error: `Lineup locking is closed. Epoch state: ${epoch.state}` },
      { status: 409 }
    );
  }

  const now = Date.now();
  if (now >= epoch.closeAt) {
    return Response.json(
      {
        error: "Lineup locking is closed for this epoch (within 24h of resolution)",
        closeAt: epoch.closeAt,
        resolutionAt: epoch.resolutionAt,
      },
      { status: 409 }
    );
  }

  const redis = getRedis();

  // Check for existing lineup — no re-locking
  const lineupKey = keys.lineup(epoch.id, division, wallet);
  const existingLineup = await redis.hget(lineupKey, "lockTs");
  if (existingLineup) {
    return Response.json(
      { error: "Lineup already locked for this epoch and division" },
      { status: 409 }
    );
  }

  // ── Payment check for paid divisions ──────────────────────────────────────
  const divisionCfg = config.divisions[division];
  if (divisionCfg.cost > 0) {
    const paymentKey = keys.payment(epoch.id, division, wallet);
    const paymentRaw = await redis.hgetall(paymentKey);

    if (!paymentRaw || (paymentRaw.status as string) !== "confirmed") {
      return Response.json(
        {
          error: `Division ${division} requires a confirmed deposit of $${divisionCfg.cost}.`,
          code: "PAYMENT_REQUIRED",
          requiredUsd: divisionCfg.cost,
          division,
        },
        { status: 402 }
      );
    }

    // Check lock extension requirement
    const lockExpiresAt = Number(paymentRaw.lockExpiresAt);
    if (lockExpiresAt < epoch.resolutionAt && !body.extendLock) {
      return Response.json(
        {
          error: `Your deposit expires before this epoch's resolution. Authorize a lock extension to continue.`,
          code: "LOCK_EXTENSION_REQUIRED",
          lockExpiresAt,
          resolutionAt: epoch.resolutionAt,
          extendCostUsd: divisionCfg.cost,
        },
        { status: 402 }
      );
    }

    // If extendLock requested, extend the lock expiry by one week
    if (body.extendLock && lockExpiresAt < epoch.resolutionAt) {
      const newExpiry = lockExpiresAt + 7 * 24 * 60 * 60 * 1000;
      await redis.hset(paymentKey, { lockExpiresAt: String(newExpiry) });
    }
  }

  // ── Fetch entry prices ─────────────────────────────────────────────────────
  let prices: Record<string, number>;
  try {
    prices = await getCoinPrices(uniquePicks);
  } catch {
    return Response.json(
      { error: "Failed to fetch current coin prices" },
      { status: 502 }
    );
  }

  const entryPrices = uniquePicks.map((coinId) => ({
    coinId,
    price: prices[coinId] ?? 0,
  }));

  // ── Build lineup hash ──────────────────────────────────────────────────────
  const hashInput = [wallet, epoch.id, division, uniquePicks.join(",")].join("|");
  const hash = createHash("sha256").update(hashInput).digest("hex");

  const lockTs = Date.now();

  // ── Persist ───────────────────────────────────────────────────────────────
  await redis.hset(lineupKey, {
    wallet,
    epochId: epoch.id,
    division: String(division),
    picks: JSON.stringify(uniquePicks),
    lockTs: String(lockTs),
    hash,
    entryPrices: JSON.stringify(entryPrices),
  });

  // Track wallet in entries set for this epoch+division
  await redis.sadd(keys.entries(epoch.id, division), wallet);

  const lineup: Lineup = {
    wallet,
    epochId: epoch.id,
    division,
    picks: uniquePicks,
    lockTs,
    hash,
    entryPrices,
  };

  return Response.json(
    { message: "Lineup locked", lineup },
    { status: 201 }
  );
}
