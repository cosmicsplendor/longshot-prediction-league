import { NextRequest } from "next/server";
import { getRedis, keys } from "@/lib/redis";
import { getAuthenticatedWallet, unauthorised } from "@/lib/auth";

const USERNAME_RE = /^[a-zA-Z0-9-]{3,32}$/;

/**
 * POST /api/user/register
 * Auth required (Bearer JWT).
 *
 * Body: { username: string }
 *
 * Sets or updates the unique username for the authenticated wallet.
 * Username rules: 3–32 chars, alphanumeric and hyphens only.
 */
export async function POST(req: NextRequest) {
  const wallet = await getAuthenticatedWallet(req);
  if (!wallet) return unauthorised();

  let body: { username?: string };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const username = body.username?.trim();
  if (!username || !USERNAME_RE.test(username)) {
    return Response.json(
      {
        error:
          "Username must be 3–32 characters, alphanumeric and hyphens only",
      },
      { status: 400 }
    );
  }

  const redis = getRedis();

  // Check uniqueness via index
  const indexKey = keys.usernameIndex(username);
  const existingOwner = await redis.get<string>(indexKey);

  if (existingOwner && existingOwner !== wallet) {
    return Response.json({ error: "Username already taken" }, { status: 409 });
  }

  // Release old username index if changing
  const userKey = keys.user(wallet);
  const oldUsername = await redis.hget<string>(userKey, "username");
  if (oldUsername && oldUsername !== username) {
    await redis.del(keys.usernameIndex(oldUsername));
  }

  // Update user record and index atomically
  await redis.hset(userKey, { username });
  await redis.set(indexKey, wallet);

  return Response.json({ wallet, username });
}
