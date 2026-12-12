import { getRedis, keys } from "@/lib/redis";
import { config } from "@/config";
import { getCoinPrices } from "@/lib/coingecko";
import { scoreLineup } from "@/lib/scoring";
import { updateEpochState, getEpochById, seasonForEpoch } from "@/lib/epoch";
import type { Lineup, Result } from "@/types";
import { createHash } from "crypto";

export interface ResolutionDivisionResult {
  division: number;
  resolved: number;
  top3: Array<{ rank: number; wallet: string; score: number }>;
  merkleRoot: string | null;
}

export interface ResolutionResult {
  epochId: string;
  divisions: ResolutionDivisionResult[];
}

/**
 * Resolves all divisions for the given epoch.
 * For each division:
 *  1. Score every locked lineup
 *  2. Write result:{epoch}:{div}:{wallet}
 *  3. Update lb:week:{epoch}:{div} sorted set
 *  4. Add to lb:season:{div}
 *  5. Return top-3 for off-chain payout
 *
 * Also computes a Merkle root over (rank, wallet, score) for each division
 * so off-chain proofs can be verified on-chain later.
 */
export async function resolveEpoch(epochId: string): Promise<ResolutionResult> {
  const redis = getRedis();
  const divisionResults: ResolutionDivisionResult[] = [];

  // Season the results accrue into — the year this epoch resolves.
  const epoch = await getEpochById(epochId);
  const season = epoch
    ? seasonForEpoch(epoch)
    : String(new Date().getUTCFullYear());

  for (const divKey of Object.keys(config.divisions)) {
    const division = Number(divKey);

    // All wallets that locked a lineup this epoch+division
    const wallets = await redis.smembers(keys.entries(epochId, division));

    if (wallets.length === 0) {
      divisionResults.push({
        division,
        resolved: 0,
        top3: [],
        merkleRoot: null,
      });
      continue;
    }

    // Score each wallet
    const scored: Array<{ wallet: string; endDollars: number }> = [];

    for (const wallet of wallets) {
      const lineupRaw = await redis.hgetall(
        keys.lineup(epochId, division, wallet)
      );
      if (!lineupRaw || Object.keys(lineupRaw).length === 0) continue;

      const lineup: Lineup = {
        wallet,
        epochId,
        division,
        picks: JSON.parse(lineupRaw.picks as string),
        lockTs: Number(lineupRaw.lockTs),
        hash: lineupRaw.hash as string,
        entryPrices: JSON.parse(lineupRaw.entryPrices as string),
      };

      const { currentDollars } = await scoreLineup(lineup);
      scored.push({ wallet, endDollars: currentDollars });
    }

    // Sort descending
    scored.sort((a, b) => b.endDollars - a.endDollars);

    // Write results + leaderboard
    const pipeline = redis.pipeline();

    for (let i = 0; i < scored.length; i++) {
      const { wallet, endDollars } = scored[i];
      const rank = i + 1;
      const returnPct =
        ((endDollars - config.lineup.virtualBudget) /
          config.lineup.virtualBudget) *
        100;

      const result: Result = {
        wallet,
        epochId,
        division,
        startDollars: config.lineup.virtualBudget,
        endDollars,
        returnPct,
        rank,
      };

      pipeline.hset(keys.result(epochId, division, wallet), {
        wallet,
        epochId,
        division: String(division),
        startDollars: String(result.startDollars),
        endDollars: String(endDollars),
        returnPct: String(returnPct),
        rank: String(rank),
      });

      // Weekly leaderboard — score = end_dollars
      pipeline.zadd(keys.lbWeek(epochId, division), {
        score: endDollars,
        member: wallet,
      });

      // Season leaderboard — accumulate into this epoch's season
      pipeline.zincrby(keys.lbSeason(season, division), endDollars, wallet);
    }

    await pipeline.exec();

    // Compute Merkle root for top results (sha256 hash tree)
    const merkleRoot = computeMerkleRoot(
      scored.map((s, i) => `${i + 1}:${s.wallet}:${s.endDollars.toFixed(6)}`)
    );

    const top3 = scored.slice(0, 3).map((s, i) => ({
      rank: i + 1,
      wallet: s.wallet,
      score: s.endDollars,
    }));

    divisionResults.push({
      division,
      resolved: scored.length,
      top3,
      merkleRoot,
    });
  }

  // Mark epoch resolved
  await updateEpochState(epochId, "resolved");

  return { epochId, divisions: divisionResults };
}

// ─── Merkle tree ──────────────────────────────────────────────────────────────

function sha256(data: string): string {
  return createHash("sha256").update(data).digest("hex");
}

/**
 * Builds a simple binary Merkle tree from an array of leaf strings.
 * Returns the root hash. Odd layers duplicate the last leaf.
 */
export function computeMerkleRoot(leaves: string[]): string | null {
  if (leaves.length === 0) return null;

  let layer = leaves.map(sha256);

  while (layer.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < layer.length; i += 2) {
      const left = layer[i];
      const right = layer[i + 1] ?? left; // duplicate last if odd
      next.push(sha256(left + right));
    }
    layer = next;
  }

  return layer[0];
}

/**
 * Generates a Merkle proof for a specific leaf index.
 * Useful for on-chain verification of a user's rank.
 */
export function computeMerkleProof(leaves: string[], index: number): string[] {
  if (leaves.length === 0 || index >= leaves.length) return [];

  let layer = leaves.map(sha256);
  const proof: string[] = [];
  let idx = index;

  while (layer.length > 1) {
    const siblingIdx = idx % 2 === 0 ? idx + 1 : idx - 1;
    if (siblingIdx < layer.length) proof.push(layer[siblingIdx]);
    idx = Math.floor(idx / 2);
    const next: string[] = [];
    for (let i = 0; i < layer.length; i += 2) {
      const left = layer[i];
      const right = layer[i + 1] ?? left;
      next.push(sha256(left + right));
    }
    layer = next;
  }

  return proof;
}
