/**
 * Anchor migration script — runs once after first deploy.
 * Calls `initialize` with devnet/mainnet USDC mint and division config.
 *
 * Usage: anchor migrate --provider.cluster devnet
 */

import * as anchor from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import type { PredictionLeague } from "../target/types/prediction_league";

// Devnet USDC mint (Circle's official devnet USDC)
const USDC_MINT_DEVNET = new PublicKey(
  "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU"
);

// Division costs in USDC micro-units (6 decimals)
// [div0, div1, div2]
const DIVISION_COSTS = [
  new anchor.BN(0),              // div 0: free
  new anchor.BN(10 * 1_000_000), // div 1: $10 USDC
  new anchor.BN(100 * 1_000_000),// div 2: $100 USDC
];

// Virtual handout values stored on-chain for reference (in cents)
const DIVISION_HANDOUTS = [
  new anchor.BN(1_000),   // $10
  new anchor.BN(10_000),  // $100
  new anchor.BN(100_000), // $1000
];

module.exports = async function (provider: anchor.AnchorProvider) {
  anchor.setProvider(provider);

  const program = anchor.workspace.PredictionLeague as anchor.Program<PredictionLeague>;

  const [configPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    program.programId
  );

  // Check if already initialised
  try {
    await program.account.config.fetch(configPda);
    console.log("Config already initialised at", configPda.toBase58());
    return;
  } catch {
    // Not yet initialised — proceed
  }

  const tx = await program.methods
    .initialize(DIVISION_COSTS, DIVISION_HANDOUTS)
    .accounts({
      config: configPda,
      usdcMint: USDC_MINT_DEVNET,
      authority: provider.wallet.publicKey,
      systemProgram: anchor.web3.SystemProgram.programId,
    })
    .rpc();

  console.log("Initialized prediction_league program");
  console.log("  Config PDA:", configPda.toBase58());
  console.log("  Tx:", tx);
};
