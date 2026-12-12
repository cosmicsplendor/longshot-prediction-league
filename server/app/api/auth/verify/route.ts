import { NextRequest } from "next/server";
import { getRedis, keys } from "@/lib/redis";
import { buildSignMessage, recoverAddress, signJwt } from "@/lib/auth";

/**
 * POST /api/auth/verify
 *
 * Body: { wallet: string, signature: string }
 *
 * Flow:
 *  1. Load nonce from Redis (errors if missing/expired)
 *  2. Reconstruct the expected message
 *  3. Recover signer address from signature
 *  4. Verify signer === wallet
 *  5. Delete nonce (single-use — prevents replay)
 *  6. Auto-create user profile if first login
 *  7. Return JWT
 */
export async function POST(req: NextRequest) {
  let body: { wallet?: string; signature?: string };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const wallet = body.wallet?.toLowerCase();
  const { signature } = body;

  if (!wallet || !/^0x[0-9a-f]{40}$/i.test(wallet)) {
    return Response.json({ error: "Invalid wallet address" }, { status: 400 });
  }
  if (!signature) {
    return Response.json({ error: "Missing signature" }, { status: 400 });
  }

  const redis = getRedis();
  const nonce = await redis.get<string>(keys.nonce(wallet));

  if (!nonce) {
    return Response.json(
      { error: "Nonce expired or not found. Request a new nonce." },
      { status: 401 }
    );
  }

  // Verify signature
  let recoveredAddress: string;
  try {
    const message = buildSignMessage(wallet, nonce);
    recoveredAddress = recoverAddress(message, signature);
  } catch {
    return Response.json({ error: "Invalid signature" }, { status: 401 });
  }

  if (recoveredAddress !== wallet) {
    return Response.json(
      { error: "Signature does not match wallet" },
      { status: 401 }
    );
  }

  // Consume nonce — prevents replay
  await redis.del(keys.nonce(wallet));

  // Auto-create user on first login
  const userKey = keys.user(wallet);
  const existing = await redis.hget(userKey, "wallet");
  if (!existing) {
    await redis.hset(userKey, {
      wallet,
      username: "",
      createdAt: String(Date.now()),
    });
  }

  const token = await signJwt(wallet);
  return Response.json({ token, wallet });
}
