# Crypto Prediction League — Monorepo

```
/
├── contracts/        Solana smart contract (Anchor)
├── server/           Next.js backend API
└── README.md
```

---

## Packages

| Package | Description |
|---------|-------------|
| `contracts/` | Anchor program — vault deposits, Merkle root posting, payout distribution |
| `server/` | Next.js 14 API — wallet auth, lineups, leaderboards, scoring, epoch management |

---

## Prerequisites

| Tool | Version | Install |
|------|---------|---------|
| Node.js | ≥ 20 | [nodejs.org](https://nodejs.org) |
| Rust | stable | `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \| sh` |
| Solana CLI | ≥ 1.18 | [docs.solana.com](https://docs.solana.com/cli/install-solana-cli-tools) |
| Anchor CLI | 0.30.1 | `cargo install --git https://github.com/coral-xyz/anchor anchor-cli --tag v0.30.1` |

---

## Quick Start

### Server

```bash
cd server
cp .env.example .env.local
# fill in Upstash Redis, JWT_SECRET, RESOLUTION_SECRET
npm install
npm run dev
```

### Contracts

```bash
cd contracts
npm install          # TypeScript test deps

# Local validator
solana-test-validator &
anchor build
anchor test

# Devnet
solana config set --url devnet
anchor build
anchor deploy --provider.cluster devnet
anchor migrate --provider.cluster devnet   # runs migrations/deploy.ts
```

---

## Trust Architecture

```
Player         Solana Program           Server (Redis)
  │                  │                       │
  ├─ deposit USDC ──►│                       │
  │                  │── emit event ─────────►│ record confirmed payment
  │                  │                       │
  │◄── lock lineup ──────────────────────────│ (off-chain only)
  │                  │                       │
  │            resolution (Saturday)         │
  │                  │◄── post Merkle root ──│ resolver posts root on-chain
  │                  │                       │
  ├─ receive payout ◄│                       │
  │  (via resolver)  │──── notify ───────────►│ /api/resolution/notify
```

- **Redis** = game state (lineups, rankings, epochs)  
- **Solana** = money layer (deposits locked in vault, payouts trustless via Merkle proof)  
- **Division 0** never touches the chain — virtual dollars only

---

## Contracts

See `contracts/programs/prediction-league/src/lib.rs`.

### Instructions

| Instruction | Who calls it | What it does |
|-------------|-------------|--------------|
| `initialize` | Admin (once) | Sets authority, USDC mint, division costs |
| `deposit` | Player | Sends USDC to vault, records lock expiry |
| `extend_lock` | Player | Extends lock by one week, charges another deposit |
| `post_merkle_root` | Resolver | Posts ranked result root on-chain |
| `distribute_payouts` | Resolver | Sends vault funds to top-3 winners |

### Accounts

| Account | PDA Seeds | Description |
|---------|-----------|-------------|
| `Config` | `["config"]` | Protocol config (authority, mint, costs) |
| `VaultAccount` | `["vault", config, division]` | Vault signer PDA |
| `DepositRecord` | `["deposit", player, division, epoch_id]` | Player deposit state |
| `ResolutionRecord` | `["resolution", epoch_id, division]` | Merkle root + top-3 |

---

## Server API

See `server/README.md` for the full endpoint reference.
