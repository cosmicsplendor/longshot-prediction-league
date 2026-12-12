import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import {
  PublicKey,
  Keypair,
  SystemProgram,
} from "@solana/web3.js";
import {
  createMint,
  createAccount,
  mintTo,
  getAccount,
} from "@solana/spl-token";
import { expect } from "chai";
import type { PredictionLeague } from "../target/types/prediction_league";

describe("prediction-league", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.PredictionLeague as Program<PredictionLeague>;

  let usdcMint: PublicKey;
  let playerKeypair: Keypair;
  let playerUsdc: PublicKey;
  let vaultUsdc: PublicKey;

  const DIVISION_COSTS = [
    new BN(0),
    new BN(10 * 1_000_000),
    new BN(100 * 1_000_000),
  ];
  const DIVISION_HANDOUTS = [
    new BN(1_000),
    new BN(10_000),
    new BN(100_000),
  ];

  const [configPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    program.programId
  );

  before(async () => {
    // Create a mock USDC mint for testing
    usdcMint = await createMint(
      provider.connection,
      (provider.wallet as anchor.Wallet).payer,
      provider.wallet.publicKey,
      null,
      6
    );

    // Fund a test player
    playerKeypair = Keypair.generate();
    const airdrop = await provider.connection.requestAirdrop(
      playerKeypair.publicKey,
      2 * anchor.web3.LAMPORTS_PER_SOL
    );
    await provider.connection.confirmTransaction(airdrop);

    // Create token accounts
    playerUsdc = await createAccount(
      provider.connection,
      (provider.wallet as anchor.Wallet).payer,
      usdcMint,
      playerKeypair.publicKey
    );
    vaultUsdc = await createAccount(
      provider.connection,
      (provider.wallet as anchor.Wallet).payer,
      usdcMint,
      provider.wallet.publicKey // vault owned by authority for now
    );

    // Mint $200 USDC to player
    await mintTo(
      provider.connection,
      (provider.wallet as anchor.Wallet).payer,
      usdcMint,
      playerUsdc,
      provider.wallet.publicKey,
      200 * 1_000_000
    );
  });

  it("initialises the config", async () => {
    await program.methods
      .initialize(DIVISION_COSTS, DIVISION_HANDOUTS)
      .accounts({
        config: configPda,
        usdcMint,
        authority: provider.wallet.publicKey,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    const cfg = await program.account.config.fetch(configPda);
    expect(cfg.authority.toBase58()).to.eq(provider.wallet.publicKey.toBase58());
    expect(cfg.divisionCosts[1].toNumber()).to.eq(10 * 1_000_000);
    expect(cfg.divisionCosts[2].toNumber()).to.eq(100 * 1_000_000);
  });

  it("records a division-1 deposit", async () => {
    const epochId = new BN(1);
    const division = 1;

    const [depositPda] = PublicKey.findProgramAddressSync(
      [
        Buffer.from("deposit"),
        playerKeypair.publicKey.toBuffer(),
        Buffer.from([division]),
        epochId.toArrayLike(Buffer, "le", 8),
      ],
      program.programId
    );

    await program.methods
      .deposit(division, epochId)
      .accounts({
        config: configPda,
        deposit: depositPda,
        vault: vaultUsdc,
        playerUsdc,
        player: playerKeypair.publicKey,
        tokenProgram: anchor.utils.token.TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([playerKeypair])
      .rpc();

    const dep = await program.account.depositRecord.fetch(depositPda);
    expect(dep.amount.toNumber()).to.eq(10 * 1_000_000);
    expect(dep.division).to.eq(division);

    const vaultBal = await getAccount(provider.connection, vaultUsdc);
    expect(Number(vaultBal.amount)).to.eq(10 * 1_000_000);
  });

  it("posts a merkle root and distributes payouts", async () => {
    const epochId = new BN(1);
    const division = 1;

    const merkleRoot = new Array(32).fill(0xab);
    const winner1 = playerKeypair.publicKey;
    const winner2 = PublicKey.default;
    const winner3 = PublicKey.default;
    const amounts = [
      new BN(6 * 1_000_000),  // 1st: $6
      new BN(3 * 1_000_000),  // 2nd: $3
      new BN(1 * 1_000_000),  // 3rd: $1
    ];

    const [resPda] = PublicKey.findProgramAddressSync(
      [
        Buffer.from("resolution"),
        epochId.toArrayLike(Buffer, "le", 8),
        Buffer.from([division]),
      ],
      program.programId
    );

    await program.methods
      .postMerkleRoot(division, epochId, merkleRoot, [winner1, winner2, winner3], amounts)
      .accounts({
        config: configPda,
        resolution: resPda,
        authority: provider.wallet.publicKey,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    const res = await program.account.resolutionRecord.fetch(resPda);
    expect(res.payoutsSent).to.eq(false);
    expect(Buffer.from(res.merkleRoot).toString("hex")).to.eq(
      Buffer.from(merkleRoot).toString("hex")
    );

    // TODO: distribute_payouts test requires winner token accounts
    // Skipped until VaultAccount PDA and vault token account are set up
  });
});
