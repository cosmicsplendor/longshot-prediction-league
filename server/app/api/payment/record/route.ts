import { NextRequest } from "next/server";
import { getRedis, keys } from "@/lib/redis";
import { getAuthenticatedWallet, unauthorised } from "@/lib/auth";
import { getCurrentEpoch } from "@/lib/epoch";
import { config, VALID_DIVISIONS } from "@/config";

/**
 * POST /api/payment/record
 * Auth required.
 *
 * Records a deposit / payment for a paid division.
 * Division 0 is free — payment not needed.
 *
 * Body:
 *   division  – 1 | 2
 *   proofRef  – transaction hash or proof reference (Solana/EVM tx)
 *
 * In production this endpoint should:
 *  - Verify the transaction on-chain (Solana / EVM RPC call)
 *  - Confirm the amount matches the division cost
 *  - Confirm the recipient is the vault address
 *
 * For now it records the proof reference and sets status = "confirmed"
 * as a placeholder for on-chain verification.
 *
 * Lock expiry = now + 7 days (one weekly period).
 * Calling again before expiry extends by another week.
 */
export async function POST(req: NextRequest) {
  const wallet = await getAuthenticatedWallet(req);
  if (!wallet) return unauthorised();

  let body: { division?: number; proofRef?: string };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const division = Number(body.division);
  if (!VALID_DIVISIONS.includes(division as 0 | 1 | 2)) {
    return Response.json({ error: "Invalid division" }, { status: 400 });
  }
  if (division === 0) {
    return Response.json(
      { error: "Division 0 is free, no payment required" },
      { status: 400 }
    );
  }

  const proofRef = body.proofRef?.trim();
  if (!proofRef) {
    return Response.json({ error: "proofRef is required" }, { status: 400 });
  }

  const divCfg = config.divisions[division];

  // ── TODO: On-chain verification placeholder ───────────────────────────────
  // const isValid = await verifySolanaTransaction(proofRef, {
  //   expectedAmount: divCfg.cost,
  //   expectedRecipient: process.env.VAULT_ADDRESS!,
  //   wallet,
  // });
  // if (!isValid) return Response.json({ error: "Invalid transaction" }, { status: 402 });

  const epoch = await getCurrentEpoch();
  const redis = getRedis();
  const paymentKey = keys.payment(epoch.id, division, wallet);

  const existing = await redis.hgetall(paymentKey);
  const now = Date.now();
  const oneWeek = 7 * 24 * 60 * 60 * 1000;

  let lockExpiresAt: number;
  if (existing && Number(existing.lockExpiresAt) > now) {
    // Extend existing lock by one more week
    lockExpiresAt = Number(existing.lockExpiresAt) + oneWeek;
  } else {
    lockExpiresAt = now + oneWeek;
  }

  await redis.hset(paymentKey, {
    wallet,
    epochId: epoch.id,
    division: String(division),
    status: "confirmed",
    proofRef,
    lockedAt: String(now),
    lockExpiresAt: String(lockExpiresAt),
  });

  return Response.json({
    message: "Payment recorded",
    division,
    divisionLabel: divCfg.label,
    requiredUsd: divCfg.cost,
    lockExpiresAt,
    epochId: epoch.id,
  });
}
