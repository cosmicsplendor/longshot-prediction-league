import { SignJWT, jwtVerify } from "jose";
import { ethers } from "ethers";
import { NextRequest } from "next/server";
import { config } from "@/config";
import type { JwtPayload } from "@/types";

const jwtSecret = () =>
  new TextEncoder().encode(config.jwt.secret);

// ─── JWT ─────────────────────────────────────────────────────────────────────

export async function signJwt(wallet: string): Promise<string> {
  return new SignJWT({ wallet: wallet.toLowerCase() })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(config.jwt.expiry)
    .sign(await jwtSecret());
}

export async function verifyJwt(token: string): Promise<JwtPayload | null> {
  try {
    const { payload } = await jwtVerify(token, await jwtSecret());
    return payload as unknown as JwtPayload;
  } catch {
    return null;
  }
}

// ─── Wallet signature verification ───────────────────────────────────────────

/**
 * Verifies an EIP-191 personal_sign signature.
 * The signed message is deterministic so the same nonce always produces
 * the same message on client and server.
 */
export function buildSignMessage(wallet: string, nonce: string): string {
  return [
    "Sign in to Crypto Prediction League",
    "",
    `Wallet: ${wallet.toLowerCase()}`,
    `Nonce: ${nonce}`,
    "",
    "This request will not trigger a blockchain transaction or cost any gas.",
  ].join("\n");
}

export function recoverAddress(message: string, signature: string): string {
  return ethers.verifyMessage(message, signature).toLowerCase();
}

// ─── Request authentication ───────────────────────────────────────────────────

/**
 * Extracts and verifies the JWT from the Authorization header.
 * Returns the wallet address or null if invalid / missing.
 */
export async function getAuthenticatedWallet(
  req: NextRequest
): Promise<string | null> {
  const authHeader = req.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7);
  const payload = await verifyJwt(token);
  return payload?.wallet ?? null;
}

/**
 * Returns an unauthorised Response when wallet is not authenticated.
 */
export function unauthorised() {
  return Response.json({ error: "Unauthorised" }, { status: 401 });
}
