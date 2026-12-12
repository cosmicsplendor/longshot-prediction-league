# Crypto Prediction League — Backend

Next.js 14 (App Router) + Upstash Redis.  
Users sign in with a crypto wallet, pick 5–10 coins per epoch, compete on weekly and season leaderboards across three divisions.

---

## Quick Start

```bash
cp .env.example .env.local
# fill in UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN, JWT_SECRET, RESOLUTION_SECRET

npm install
npm run dev
```

---

## Environment Variables

| Variable | Description |
|----------|-------------|
| `UPSTASH_REDIS_REST_URL` | Upstash REST endpoint |
| `UPSTASH_REDIS_REST_TOKEN` | Upstash REST token |
| `JWT_SECRET` | 32+ char secret for JWT signing |
| `RESOLUTION_SECRET` | Secret header value for admin resolution endpoints |
| `COINGECKO_API_KEY` | Optional — omit for free tier |
| `COINGECKO_BASE_URL` | Switch to Pro URL if using a Pro key |
| `DIVISION_1_COST_USD` | Deposit required for Division 1 (default 10) |
| `DIVISION_2_COST_USD` | Deposit required for Division 2 (default 100) |
| `MIN_MARKET_CAP_USD` | Hard floor for coin search results (default 10M) |
| `MIN_LIQUIDITY_USD` | Min 24h volume floor (default 100K) |
| `MAJORS_MARKET_CAP_USD` | Threshold for "majors" filter (default 1B) |
| `VOLATILE_CHANGE_THRESHOLD` | Min abs 24h% for "volatile" filter (default 10) |
| `COIN_SEARCH_CACHE_TTL` | Redis cache TTL for coin search (seconds, default 120) |
| `WEEKLY_LB_CACHE_TTL` | Redis cache TTL for weekly LB (default 30) |
| `SEASON_LB_CACHE_TTL` | Redis cache TTL for season LB (default 60) |
| `PRICE_CACHE_TTL` | Redis cache TTL for price lookups (default 60) |

---

## API Reference

### Authentication

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/auth/nonce?wallet=0x...` | Get a sign nonce |
| `POST` | `/api/auth/verify` | Verify signature, receive JWT |

**Sign-in flow:**
1. `GET /api/auth/nonce?wallet=0xYOUR_WALLET` → `{ nonce }`
2. Client signs the message (see `lib/auth.ts → buildSignMessage`)
3. `POST /api/auth/verify` with `{ wallet, signature }` → `{ token }`
4. All subsequent requests: `Authorization: Bearer <token>`

---

### Users

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/user/[wallet]` | Get user profile |
| `POST` | `/api/user/register` | Set/update username (auth required) |

---

### Epoch

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/epoch/current` | Active epoch info (public) |

---

### Coins

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/coins/search` | Search coins (auth required) |

**Query params:** `q`, `trending`, `majors`, `meme`, `volatile`, `minMarketCap`, `minLiquidity`

---

### Lineups

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/lineup/lock` | Lock 5–10 picks (auth required) |
| `GET` | `/api/lineup/[wallet]?division=&epoch=` | View a lineup (auth required) |

**Lock body:** `{ picks: string[], division: 0|1|2, extendLock?: boolean }`

---

### Payments

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/payment/record` | Record deposit proof (auth required) |
| `GET` | `/api/payment/status?division=` | Check payment status (auth required) |

---

### Portfolio

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/portfolio/[wallet]?division=&epoch=` | Live position, rank, season score |

---

### Leaderboards

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/leaderboard/week?epoch=&division=&limit=&offset=` | Weekly leaderboard |
| `GET` | `/api/leaderboard/season?division=&limit=&offset=` | Season leaderboard |

Both return `{ entries, total, myRank, myScore }`.

---

### Resolution (Admin / Scheduler)

Requires header `X-Resolution-Secret: <RESOLUTION_SECRET>`.

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/resolution/trigger` | Trigger epoch resolution |
| `POST` | `/api/resolution/notify` | Receive off-chain payout confirmation |

---

## Redis Key Schema

```
nonce:{wallet}                    STRING   TTL 10m
user:{wallet}                     HASH     wallet, username, createdAt
username:{username}               STRING   → wallet (uniqueness index)
epoch:{id}                        HASH     id, state, openAt, closeAt, resolutionAt
epoch:current                     STRING   → epoch id
lineup:{epoch}:{div}:{wallet}     HASH     picks, lockTs, hash, entryPrices
entries:{epoch}:{div}             SET      wallets with locked lineups
payment:{epoch}:{div}:{wallet}    HASH     status, proofRef, lockedAt, lockExpiresAt
result:{epoch}:{div}:{wallet}     HASH     startDollars, endDollars, returnPct, rank
lb:week:{epoch}:{div}             ZSET     score = endDollars
lb:season:{div}                   ZSET     score = accumulated dollars
coins:search:{base64key}          STRING   cached CoinGecko results (TTL configurable)
coins:price:{coinId}              STRING   cached price (TTL 60s)
resolution:notify:{epoch}:{div}   STRING   off-chain payout receipt
```

---

## Scoring Formula

```
budget = $100 (virtual)
allocation = budget / numPicks

for each pick:
  units        = allocation / entryPrice
  currentValue = units * currentPrice

portfolioValue = Σ currentValue
returnPct      = (portfolioValue - budget) / budget * 100
```

---

## Divisions

| Division | Cost | Handout (virtual $) |
|----------|------|----------------------|
| 0 (Free) | $0 | $10 |
| 1 (Bronze) | $10 USDC | $100 |
| 2 (Gold) | $100 USDC | $1,000 |

Leaderboards are per-division only. No global ranking across divisions.

---

## Epoch Lifecycle

```
OPEN  ──► (players lock lineups) ──► LOCKED (24h before resolution)
                                            │
                                     Saturday 20:00 UTC
                                            │
                                       RESOLVED ──► next epoch created
```

Lock extension: if `payment.lockExpiresAt < epoch.resolutionAt`, client must POST `/api/lineup/lock` with `extendLock: true`.

---

## Merkle Proofs

Resolution computes a Merkle root over `rank:wallet:endDollars` for each division.  
`lib/resolution.ts` exports `computeMerkleProof(leaves, index)` for generating per-wallet inclusion proofs for on-chain verification.
