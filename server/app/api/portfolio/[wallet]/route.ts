import { NextRequest } from "next/server";
import { getAuthenticatedWallet, unauthorised } from "@/lib/auth";
import { getCurrentEpoch, getEpochById } from "@/lib/epoch";
import { buildPortfolioView } from "@/lib/scoring";
import { VALID_DIVISIONS } from "@/config";

/**
 * GET /api/portfolio/[wallet]?epoch=&division=
 * Auth required.
 *
 * Returns the live portfolio view for a wallet:
 *  - Each pick with entry/current price, allocation, current value, return %
 *  - Total portfolio value and return %
 *  - This week's rank (if resolved or from live scoring)
 *  - Season score
 */
export async function GET(
  req: NextRequest,
  { params }: { params: { wallet: string } }
) {
  const authWallet = await getAuthenticatedWallet(req);
  if (!authWallet) return unauthorised();

  const wallet = params.wallet.toLowerCase();
  if (!/^0x[0-9a-f]{40}$/i.test(wallet)) {
    return Response.json({ error: "Invalid wallet address" }, { status: 400 });
  }

  const sp = req.nextUrl.searchParams;
  const division = Number(sp.get("division") ?? 0);
  if (!VALID_DIVISIONS.includes(division as 0 | 1 | 2)) {
    return Response.json({ error: "Invalid division" }, { status: 400 });
  }

  let epochId = sp.get("epoch");
  if (epochId) {
    const epoch = await getEpochById(epochId);
    if (!epoch) return Response.json({ error: "Epoch not found" }, { status: 404 });
  } else {
    const epoch = await getCurrentEpoch();
    epochId = epoch.id;
  }

  try {
    const portfolio = await buildPortfolioView(wallet, epochId, division);
    if (!portfolio) {
      return Response.json(
        { error: "No lineup found for this wallet/epoch/division" },
        { status: 404 }
      );
    }
    return Response.json(portfolio);
  } catch (err) {
    console.error("[portfolio]", err);
    return Response.json(
      { error: "Failed to compute portfolio" },
      { status: 502 }
    );
  }
}
