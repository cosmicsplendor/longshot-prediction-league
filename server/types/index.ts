// ─── Auth ───────────────────────────────────────────────────────────────────

export interface JwtPayload {
  wallet: string;
  iat?: number;
  exp?: number;
}

// ─── Users ───────────────────────────────────────────────────────────────────

export interface UserProfile {
  wallet: string;
  username: string | null;
  createdAt: number; // unix ms
}

// ─── Epochs ──────────────────────────────────────────────────────────────────

export type EpochState = "open" | "locked" | "resolved";

export interface Epoch {
  id: string;
  state: EpochState;
  openAt: number;   // unix ms
  closeAt: number;  // unix ms — when new locks are no longer accepted (24h before resolution)
  resolutionAt: number; // unix ms — Saturday resolution timestamp
}

// ─── Lineups ─────────────────────────────────────────────────────────────────

export interface EntryPrice {
  coinId: string;
  price: number; // USD price at lock time
}

export interface Lineup {
  wallet: string;
  epochId: string;
  division: number;
  picks: string[];        // array of coinGecko coin IDs
  lockTs: number;         // unix ms
  hash: string;           // sha256(wallet + epochId + division + picks.join(','))
  entryPrices: EntryPrice[]; // price of each coin at lock time
}

// ─── Payments ────────────────────────────────────────────────────────────────

export type PaymentStatus = "pending" | "confirmed" | "expired";

export interface Payment {
  wallet: string;
  epochId: string;
  division: number;
  status: PaymentStatus;
  proofRef: string | null;  // tx hash or proof reference
  lockedAt: number;         // unix ms
  lockExpiresAt: number;    // unix ms — end of paid period
}

// ─── Results ─────────────────────────────────────────────────────────────────

export interface Result {
  wallet: string;
  epochId: string;
  division: number;
  startDollars: number;
  endDollars: number;
  returnPct: number;
  rank: number;
}

// ─── Leaderboard ─────────────────────────────────────────────────────────────

export interface LeaderboardEntry {
  rank: number;
  wallet: string;
  username: string | null;
  score: number; // virtual dollars
}

// ─── Coins ───────────────────────────────────────────────────────────────────

export interface CoinSearchFilters {
  query?: string;
  trending?: boolean;
  majors?: boolean;
  meme?: boolean;
  volatile?: boolean;
  minMarketCap?: number;
  minLiquidity?: number;
}

export interface CoinResult {
  id: string;
  symbol: string;
  name: string;
  image: string;
  currentPrice: number;
  marketCap: number;
  marketCapRank: number | null;
  totalVolume: number;
  priceChangePercent24h: number;
  categories?: string[];
}

// ─── Portfolio ───────────────────────────────────────────────────────────────

export interface PickPosition {
  coinId: string;
  symbol: string;
  name: string;
  entryPrice: number;
  currentPrice: number;
  allocation: number;         // virtual $ allocated
  currentValue: number;       // current virtual $
  returnPct: number;
}

export interface PortfolioView {
  wallet: string;
  epochId: string;
  division: number;
  picks: PickPosition[];
  startDollars: number;
  currentDollars: number;
  returnPct: number;
  weekRank: number | null;
  seasonScore: number;
}

// ─── API Helpers ─────────────────────────────────────────────────────────────

export interface ApiError {
  error: string;
  code?: string;
}
