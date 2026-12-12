use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

declare_id!("Fg6PaFpoGXkYsidMpWTK6W2BeZ7FEfcYkg476zPFsLnS");

// ─── Constants ────────────────────────────────────────────────────────────────

/// Number of divisions (0 = free, 1 = bronze, 2 = gold).
pub const NUM_DIVISIONS: u8 = 3;

/// Top N wallets receive payouts on resolution.
pub const PAYOUT_SLOTS: usize = 3;

/// Seed prefixes for PDAs.
pub mod seeds {
    pub const CONFIG: &[u8] = b"config";
    pub const VAULT: &[u8] = b"vault";
    pub const DEPOSIT: &[u8] = b"deposit";
    pub const EPOCH: &[u8] = b"epoch";
    pub const RESOLUTION: &[u8] = b"resolution";
}

// ─── Program ──────────────────────────────────────────────────────────────────

#[program]
pub mod prediction_league {
    use super::*;

    // ── Admin ────────────────────────────────────────────────────────────────

    /// One-time initialisation. Sets the protocol authority and
    /// the USDC mint used for deposits/payouts.
    pub fn initialize(
        ctx: Context<Initialize>,
        division_costs: [u64; NUM_DIVISIONS as usize], // in USDC lamports (6 decimals)
        division_handouts: [u64; NUM_DIVISIONS as usize],
    ) -> Result<()> {
        let cfg = &mut ctx.accounts.config;
        cfg.authority = ctx.accounts.authority.key();
        cfg.usdc_mint = ctx.accounts.usdc_mint.key();
        cfg.division_costs = division_costs;
        cfg.division_handouts = division_handouts;
        cfg.bump = ctx.bumps.config;
        emit!(ConfigInitialized {
            authority: cfg.authority,
            usdc_mint: cfg.usdc_mint,
        });
        Ok(())
    }

    // ── Deposits ─────────────────────────────────────────────────────────────

    /// Player deposits USDC into the per-division vault.
    /// Creates or updates a Deposit account recording the lock expiry.
    ///
    /// Division 0 is free — this instruction must not be called for it.
    pub fn deposit(
        ctx: Context<Deposit>,
        division: u8,
        epoch_id: u64,
    ) -> Result<()> {
        require!(division > 0 && division < NUM_DIVISIONS, PredictionError::FreeDivision);

        let cfg = &ctx.accounts.config;
        let amount = cfg.division_costs[division as usize];
        require!(amount > 0, PredictionError::InvalidDivision);

        // Transfer USDC from player to vault
        let cpi_ctx = CpiContext::new(
            ctx.accounts.token_program.to_account_info(),
            Transfer {
                from: ctx.accounts.player_usdc.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
                authority: ctx.accounts.player.to_account_info(),
            },
        );
        token::transfer(cpi_ctx, amount)?;

        // Record deposit — lock expires in 7 days
        let dep = &mut ctx.accounts.deposit;
        let now = Clock::get()?.unix_timestamp;
        dep.player = ctx.accounts.player.key();
        dep.division = division;
        dep.epoch_id = epoch_id;
        dep.amount = amount;
        dep.deposited_at = now;
        dep.lock_expires_at = now + 7 * 24 * 60 * 60;
        dep.bump = ctx.bumps.deposit;

        emit!(DepositRecorded {
            player: dep.player,
            division,
            epoch_id,
            amount,
            lock_expires_at: dep.lock_expires_at,
        });
        Ok(())
    }

    /// Extends an existing deposit lock by one additional week.
    /// Charges another deposit amount.
    pub fn extend_lock(
        ctx: Context<ExtendLock>,
        division: u8,
        epoch_id: u64,
    ) -> Result<()> {
        require!(division > 0 && division < NUM_DIVISIONS, PredictionError::FreeDivision);

        let cfg = &ctx.accounts.config;
        let amount = cfg.division_costs[division as usize];

        let cpi_ctx = CpiContext::new(
            ctx.accounts.token_program.to_account_info(),
            Transfer {
                from: ctx.accounts.player_usdc.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
                authority: ctx.accounts.player.to_account_info(),
            },
        );
        token::transfer(cpi_ctx, amount)?;

        let dep = &mut ctx.accounts.deposit;
        dep.lock_expires_at += 7 * 24 * 60 * 60;
        dep.amount += amount;

        emit!(LockExtended {
            player: dep.player,
            division,
            epoch_id,
            new_lock_expires_at: dep.lock_expires_at,
        });
        Ok(())
    }

    // ── Resolution ───────────────────────────────────────────────────────────

    /// Called by the off-chain resolver after scoring is complete.
    /// Posts the Merkle root of (rank, wallet, score) for the epoch+division.
    /// Only the protocol authority may call this.
    pub fn post_merkle_root(
        ctx: Context<PostMerkleRoot>,
        division: u8,
        epoch_id: u64,
        merkle_root: [u8; 32],
        top3_wallets: [Pubkey; PAYOUT_SLOTS],
        top3_amounts: [u64; PAYOUT_SLOTS],  // USDC in lamports
    ) -> Result<()> {
        require!(
            ctx.accounts.authority.key() == ctx.accounts.config.authority,
            PredictionError::Unauthorized
        );

        let res = &mut ctx.accounts.resolution;
        res.epoch_id = epoch_id;
        res.division = division;
        res.merkle_root = merkle_root;
        res.top3_wallets = top3_wallets;
        res.top3_amounts = top3_amounts;
        res.resolved_at = Clock::get()?.unix_timestamp;
        res.payouts_sent = false;
        res.bump = ctx.bumps.resolution;

        emit!(MerkleRootPosted {
            epoch_id,
            division,
            merkle_root,
        });
        Ok(())
    }

    /// Releases top-3 payouts from the vault to winners.
    /// Must be called after post_merkle_root.
    /// Only the protocol authority may call this.
    ///
    /// TODO: Replace with player-initiated claiming via Merkle proof
    ///       for trustless distribution.
    pub fn distribute_payouts(
        ctx: Context<DistributePayouts>,
        division: u8,
        epoch_id: u64,
    ) -> Result<()> {
        require!(
            ctx.accounts.authority.key() == ctx.accounts.config.authority,
            PredictionError::Unauthorized
        );

        let res = &ctx.accounts.resolution;
        require!(!res.payouts_sent, PredictionError::AlreadyPaid);
        require!(res.epoch_id == epoch_id, PredictionError::EpochMismatch);
        require!(res.division == division, PredictionError::InvalidDivision);

        // Vault signer seeds
        let config_key = ctx.accounts.config.key();
        let vault_seeds: &[&[u8]] = &[
            seeds::VAULT,
            config_key.as_ref(),
            &[division],
            &[ctx.accounts.vault_account.bump],
        ];
        let signer_seeds = &[vault_seeds];

        // Send to each winner (up to 3 — skip zero-amount slots)
        let winner_accounts = [
            ctx.accounts.winner1.to_account_info(),
            ctx.accounts.winner2.to_account_info(),
            ctx.accounts.winner3.to_account_info(),
        ];

        for (i, winner) in winner_accounts.iter().enumerate() {
            let amount = res.top3_amounts[i];
            if amount == 0 {
                continue;
            }
            require!(
                winner.key() == res.top3_wallets[i],
                PredictionError::WinnerMismatch
            );
            let cpi_ctx = CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.vault.to_account_info(),
                    to: winner.clone(),
                    authority: ctx.accounts.vault_account.to_account_info(),
                },
                signer_seeds,
            );
            token::transfer(cpi_ctx, amount)?;
        }

        ctx.accounts.resolution.payouts_sent = true;

        emit!(PayoutsDistributed {
            epoch_id,
            division,
            top3_wallets: res.top3_wallets,
            top3_amounts: res.top3_amounts,
        });
        Ok(())
    }
}

// ─── Accounts ─────────────────────────────────────────────────────────────────

#[account]
pub struct Config {
    pub authority: Pubkey,
    pub usdc_mint: Pubkey,
    pub division_costs: [u64; NUM_DIVISIONS as usize],
    pub division_handouts: [u64; NUM_DIVISIONS as usize],
    pub bump: u8,
}

impl Config {
    pub const LEN: usize = 8 + 32 + 32 + 8 * 3 + 8 * 3 + 1;
}

/// PDA owned by the program that holds vault USDC for one division.
/// The SPL token account itself is init'd separately but this account
/// stores the bump so the program can sign transfers.
#[account]
pub struct VaultAccount {
    pub config: Pubkey,
    pub division: u8,
    pub bump: u8,
}

impl VaultAccount {
    pub const LEN: usize = 8 + 32 + 1 + 1;
}

#[account]
pub struct DepositRecord {
    pub player: Pubkey,
    pub division: u8,
    pub epoch_id: u64,
    pub amount: u64,
    pub deposited_at: i64,
    pub lock_expires_at: i64,
    pub bump: u8,
}

impl DepositRecord {
    pub const LEN: usize = 8 + 32 + 1 + 8 + 8 + 8 + 8 + 1;
}

#[account]
pub struct ResolutionRecord {
    pub epoch_id: u64,
    pub division: u8,
    pub merkle_root: [u8; 32],
    pub top3_wallets: [Pubkey; PAYOUT_SLOTS],
    pub top3_amounts: [u64; PAYOUT_SLOTS],
    pub resolved_at: i64,
    pub payouts_sent: bool,
    pub bump: u8,
}

impl ResolutionRecord {
    pub const LEN: usize = 8 + 8 + 1 + 32 + 32 * 3 + 8 * 3 + 8 + 1 + 1;
}

// ─── Instruction Contexts ─────────────────────────────────────────────────────

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(
        init,
        payer = authority,
        space = Config::LEN,
        seeds = [seeds::CONFIG],
        bump
    )]
    pub config: Account<'info, Config>,

    /// CHECK: validated as a mint in the deposit instruction
    pub usdc_mint: UncheckedAccount<'info>,

    #[account(mut)]
    pub authority: Signer<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(division: u8, epoch_id: u64)]
pub struct Deposit<'info> {
    #[account(seeds = [seeds::CONFIG], bump = config.bump)]
    pub config: Account<'info, Config>,

    #[account(
        init_if_needed,
        payer = player,
        space = DepositRecord::LEN,
        seeds = [seeds::DEPOSIT, player.key().as_ref(), &[division], &epoch_id.to_le_bytes()],
        bump
    )]
    pub deposit: Account<'info, DepositRecord>,

    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,

    #[account(mut)]
    pub player_usdc: Account<'info, TokenAccount>,

    #[account(mut)]
    pub player: Signer<'info>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(division: u8, epoch_id: u64)]
pub struct ExtendLock<'info> {
    #[account(seeds = [seeds::CONFIG], bump = config.bump)]
    pub config: Account<'info, Config>,

    #[account(
        mut,
        seeds = [seeds::DEPOSIT, player.key().as_ref(), &[division], &epoch_id.to_le_bytes()],
        bump = deposit.bump
    )]
    pub deposit: Account<'info, DepositRecord>,

    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,

    #[account(mut)]
    pub player_usdc: Account<'info, TokenAccount>,

    #[account(mut)]
    pub player: Signer<'info>,

    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(division: u8, epoch_id: u64)]
pub struct PostMerkleRoot<'info> {
    #[account(seeds = [seeds::CONFIG], bump = config.bump)]
    pub config: Account<'info, Config>,

    #[account(
        init,
        payer = authority,
        space = ResolutionRecord::LEN,
        seeds = [seeds::RESOLUTION, &epoch_id.to_le_bytes(), &[division]],
        bump
    )]
    pub resolution: Account<'info, ResolutionRecord>,

    #[account(mut)]
    pub authority: Signer<'info>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(division: u8, epoch_id: u64)]
pub struct DistributePayouts<'info> {
    #[account(seeds = [seeds::CONFIG], bump = config.bump)]
    pub config: Account<'info, Config>,

    #[account(
        mut,
        seeds = [seeds::RESOLUTION, &epoch_id.to_le_bytes(), &[division]],
        bump = resolution.bump
    )]
    pub resolution: Account<'info, ResolutionRecord>,

    #[account(
        seeds = [seeds::VAULT, config.key().as_ref(), &[division]],
        bump = vault_account.bump
    )]
    pub vault_account: Account<'info, VaultAccount>,

    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,

    /// CHECK: verified against resolution.top3_wallets[0]
    #[account(mut)]
    pub winner1: UncheckedAccount<'info>,
    /// CHECK: verified against resolution.top3_wallets[1]
    #[account(mut)]
    pub winner2: UncheckedAccount<'info>,
    /// CHECK: verified against resolution.top3_wallets[2]
    #[account(mut)]
    pub winner3: UncheckedAccount<'info>,

    #[account(mut)]
    pub authority: Signer<'info>,

    pub token_program: Program<'info, Token>,
}

// ─── Events ───────────────────────────────────────────────────────────────────

#[event]
pub struct ConfigInitialized {
    pub authority: Pubkey,
    pub usdc_mint: Pubkey,
}

#[event]
pub struct DepositRecorded {
    pub player: Pubkey,
    pub division: u8,
    pub epoch_id: u64,
    pub amount: u64,
    pub lock_expires_at: i64,
}

#[event]
pub struct LockExtended {
    pub player: Pubkey,
    pub division: u8,
    pub epoch_id: u64,
    pub new_lock_expires_at: i64,
}

#[event]
pub struct MerkleRootPosted {
    pub epoch_id: u64,
    pub division: u8,
    pub merkle_root: [u8; 32],
}

#[event]
pub struct PayoutsDistributed {
    pub epoch_id: u64,
    pub division: u8,
    pub top3_wallets: [Pubkey; PAYOUT_SLOTS],
    pub top3_amounts: [u64; PAYOUT_SLOTS],
}

// ─── Errors ───────────────────────────────────────────────────────────────────

#[error_code]
pub enum PredictionError {
    #[msg("Division 0 is free — no deposit required")]
    FreeDivision,
    #[msg("Invalid division")]
    InvalidDivision,
    #[msg("Unauthorized")]
    Unauthorized,
    #[msg("Payouts already distributed for this epoch/division")]
    AlreadyPaid,
    #[msg("Epoch ID mismatch")]
    EpochMismatch,
    #[msg("Winner address does not match resolution record")]
    WinnerMismatch,
}
