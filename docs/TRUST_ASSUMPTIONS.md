# Trust Assumptions

This document states assumptions the Crypto Prediction League relies on, what isn't explicitly guaranteed. 


---

## 1. The model in one line

> On-chain = custody + commitments + lock enforcement.
> Web2 = compute + serve.
> Data Dump = source of truth for scores.
> Merkle roots = the proof that data hasn't been tampered with.

The operator **can** misbehave, but cannot do so *secretly*: any wrong result is
provable by anyone who holds the dump. The enforcement mechanism is **reputational**,
not financial (see §6). We call this **verifiable accountability**, not trustlessness.

---

## 2. On-chain vs off-chain

| Concern | Source of truth | Lives where | Notes |
|---|---|---|---|
| User funds (deposits, prizes) | **Solana** | on-chain vault | web2 has zero control |
| Lock duration / eligibility | **Solana** | on-chain timestamps | enforced on balances, not by web2 flags |
| Tier / entry proof (paid a deposit) | **Solana** | deposit records | read from chain, never from Redis |
| Merkle root per `(season, epoch, division)` | **Solana** | program PDA | permanent, one 32-byte root each |
| Full leaderboard data | **The dump** | off-chain (fs → IPFS) | canonical JSON, content-addressed |
| Merkle proofs (per user) | derived | off-chain | generated from the dump on demand |
| Scores / portfolio value | **Web2** (committed) | Redis + computed | reproducible from the dump |
| Usernames, profiles, session | **Web2** | Redis | convenience only, no trust weight |
| Live leaderboard (fun) | **Web2** | Redis, 30s cache | provisional, never committed |

**Rule of thumb:** money and commitments are on-chain; computation and UX are off-chain,
and everything off-chain that matters is anchored by an on-chain root.

---

## 3. What we trust, and why

1. **CoinGecko as the price oracle.** Accepted as a social convention ("everyone agrees
   this is the price"). We do **not** re-derive prices; we consume them.
   - *Mitigation:* the exact prices used at resolution are **frozen into the dump**
     (coin id, value, bucket timestamp, fetch time, raw-response hash). The dump is
     authoritative; a later CoinGecko query is only a cross-check.
2. **The operator posts the correct Merkle root.** This is the *only* trusted write.
   - *Mitigation:* it is fully verifiable after the fact (§5). The operator's power is
     reduced to "publish the right root."
3. **The operator's key and infrastructure** (redundant cron + manual oversight) for
   *liveness* — i.e. actually submitting resolutions and payouts. See §8.
4. **Data availability** — someone, somewhere, holds a copy of the dump. See §7.
5. **Vault keepers and the lending protocol** — the actors that execute the yield strategy.
   See §11 for the strategy and the new exposure this introduces.

Nothing else is trusted. In particular, we do **not** trust web2 state for custody or
for anything that gates money.

---

## 4. Resolution flow

1. **Lock (per user, off-chain).** Lineup (5–10 unique coins) + entry prices recorded.
   No chain cost. Not editable for the epoch.
2. **Freeze prices.** At resolution time `T` (Saturday 20:00 UTC), fetch the **closed
   candle whose close-time == `T`** (CoinGecko OHLC / market-chart-range). Closed = stable
   = re-queryable. Live spot is never used for the final table.
3. **Score (deterministic).** Equal-weight allocation, `units = allocation / entryPrice`,
   `value = units × resolutionPrice`, summed, sorted **descending by final value**.
   See `server/lib/scoring.ts`, `server/lib/resolution.ts`.
4. **Commit.** Build the Merkle tree over the ranked leaderboard; publish
   `(root, epoch, division, top3)` on-chain; write the canonical dump off-chain.
5. **Publish the final table** (frozen, reproducible) for ~8 hours until the next window.
6. **Payout.** Winners are paid against the committed result (top-N stored on-chain, or
   permissionless Merkle-claim for large sets). The record persists until the **next
   period's settlement clears it** (see §8).

### Canonicalization (must be frozen and public)

Any change here breaks every proof. Pin once, never touch:

- Leaf format for the leaderboard tree: `rank:wallet:endDollars.toFixed(6)`.
- Hash function: **SHA-256**; internal-node concatenation rule and odd-node duplication
  rule as implemented in `server/lib/resolution.ts`.
- **Domain separation** between leaves and internal nodes (recommended; not yet in code).
- **Tie-break rule** for equal `endDollars` — **currently undefined, must be pinned**
  (suggest: earlier lock timestamp, then wallet address lexicographically). Without it the
  root is non-deterministic across runs.

---

## 5. What anyone can verify

Given the dump + the on-chain root, any third party can:

1. **Recompute the ranking** from the frozen prices and locked lineups. (Prices can also
   be spot-checked against CoinGecko historical data.)
2. **Rebuild the Merkle tree** and compare to the on-chain root → **match = honest,
   mismatch = provable tamper.**
3. **Prove their own inclusion** at a given rank/score with an O(log n) Merkle proof
   checked against the on-chain root — without trusting the backend.

**What a root does and does not prove:**

- ✅ **Integrity / non-repudiation** — the results were fixed at time `T` and not altered.
- ❌ **Correctness** — correctness comes from *published inputs + a deterministic rule*,
  verified by recomputation. The root is the anchor that makes recomputation checkable.

---

## 6. Enforcement model (important)

**Disputes do not refund. They stain trust.**

- A proven mismatch does not automatically move money back. Recovery is out of scope.
- The operator is incentivized to stay honest because dishonesty is publicly provable and
  would end the business ("can't trust me → don't come here").
- **Accepted weaknesses of this model:**
  - *Rug asymmetry* — the incentive to cheat (and exit) grows with TVL, so reputational
    deterrence is strongest when stakes are small and weakest when they are large.
  - *Detection is not automatic* — the stain only lands if someone actually recomputes.
    We rely on making verification cheap + tooling so it happens.
- **Optional future lever:** a proposer **bond** converts "stain" into "cost." Not in
  scope now.

---

## 7. Data availability

The dump is nothing if it can't be retrieved.

- Canonical JSON, **content-addressed** (named by a hash), served from the operator's
  filesystem first, **IPFS/pins later**.
- Redis is *not* the dump — Redis holds hot, small, mutable state; the dump is the frozen
  artifact (potentially large / many rows → object storage, not Redis).
- **Risk:** if the operator withholds the dump, no one can verify anything. Therefore the
  dump must be **pinned/mirrored** somewhere the operator cannot censor. Until that is
  true, the "provable" guarantee is conditional on availability.

---

## 8. Custody vs liveness (the distinction to keep straight)

- **Custody:** web2 has **zero control**. Funds sit in the on-chain vault; web2 cannot move
  them. If web2 dies, custody is safe. Lock durations are enforced by on-chain timestamps,
  not by web2. ✅
- **Liveness:** web2 (or the operator key) *does* control **finalization/timing**. If the
  only entity that can post a root vanishes, rewards **freeze** — not stolen, stuck.
  - *Mitigation:* make root proposal **permissionless** (anyone may propose against the
    committed data, subject to the detection mechanism). Then a dead web2 does not stop
    settlement.
- **Settlement ordering:** the next period's resolution must **not** proceed until the
  previous period is settled (`settled` marker). Clear must be **permissionless,
  idempotent (`claimed` guard), and have an escrow fallback** (a PDA that always exists)
  so a single uncreatable winner token account cannot deadlock the game.

**User-facing claim we stand behind:** *"web2 can't touch your money."*
We do **not** claim "web2 can't affect anything."

---

## 9. Division 0 (free tier)

Free users get **no per-user on-chain state** (cost is not justified).

- They are still covered by the **batched epoch root** (one root covers all divisions /
  participants), so they get inclusion-verifiable results at ~zero marginal cost.
- Their verifiability comes from the dump + root, not from custody — there is no money at
  stake for them.
- A **sponsored** bucket can give Div 0 an on-chain footprint: **top-3 + a Merkle root**
  per period (still minimal, no per-user state). See §11.
- Real trustless guarantees (vault, claim) apply where real money is: Divisions 1 and 2.

---

## 10. Season table

- Season id = the **year the epoch resolves** (`server/lib/epoch.ts`).
- Season standings accumulate from resolved epochs; keys are season-scoped so a new year
  naturally resets.
- Season integrity = a **hash chain over that season's epoch roots** (each epoch root
  linked to the previous) **plus a season root**. Each epoch remains independently
  verifiable; the chain adds ordering and completeness (no dropped/reordered epochs).
- Publish the final season table + its root on resolution.

---

## 11. Funds, Vault Strategy & Prize Pool

### Deposits are sybil resistance, not payment

User deposits are a **sybil-resistance lock**, not a fee and not the prize money. Funds are
locked for the period and returned (subject to the lock rules); they are never spent
directly on prizes.

### Vault management (deterministic, permissionless-triggered)

The vault puts the locked funds to work to *earn* the prize pool:

- Managed either by **off-chain keepers executing deterministic rules**, or by **the
  program itself** (on-chain instructions). The rules are fixed and public — keepers choose
  *when* to act, not *what* the strategy is.
- **Permissionless triggers:** anyone can call the rebalance/harvest instruction. Liveness
  does not depend on a single keeper.
- **Strategy:** hold a **withdrawable buffer** (liquid, covers pending withdrawals and
  payouts) and allocate **most of the funds into a lending protocol** (e.g. a Solana
  money-market) to earn interest.
- The buffer must always cover outstanding withdrawals + payouts, so user funds stay
  **withdrawable at all times**.

### Trust implications (explicit)

This introduces exposures that a plain vault does not have:

- **Keepers are a trust point for strategy execution.** Constrained by deterministic rules,
  but still an actor. If the program itself manages the vault, this shifts to on-chain
  program risk instead.
- **Lending-protocol risk is real alongside long-tail smart contract risks:** smart-contract risk, liquidity/withdrawal
  risk, interest-rate risk. If the protocol cannot be withdrawn from, **user principal is
  at risk** .
- Permissionless triggers remove single-keeper reliance for *liveness*, but **not** for
  *strategy correctness*.

### Prize distribution

- Prize money = **interest earned** by the vault.
- **15% protocol fee** on interest.
- Of the remaining 85%: **50% → weekly winners**, **50% → annual (season) winners**.

### Sponsorships (permissionless)

- Anyone can deposit into a **sponsor bucket** scoped to `(division, season | week)`.
- Sponsorship is **permissionless** and **open** — including **Division 0 (free)**, which
  can be sponsored too.
- Sponsored funds top up that bucket's prize pool and are distributed by the same
  deterministic winner rules.

### On-chain footprint for Division 0

Because a free bucket can be sponsored, Div 0 gains a small on-chain footprint:
**top-3 winners + a Merkle root** per period. Still minimal — **no per-user on-chain
state**.

---

## 12. Payments & tiers

- Tier / eligibility is proven by an **on-chain deposit record** (`wallet, division,
  epoch`), read from Solana — **not** from Redis.
- *Current gap:* `POST /api/payment/record` still marks payments `confirmed` from a
  caller-supplied `proofRef` without on-chain verification. This must be replaced by a
  real chain read before it can be trusted (see §13).

---


## 13. Known gaps / not-yet-true (do not over-claim)

Track these — each is a place the docs would otherwise lie:

- [ ] Server **never posts the Merkle root** on-chain (no Solana client in the backend).
- [ ] **Payment verification is stubbed** — `proofRef` is trusted (see §12).
- [ ] **Payouts are authority-signed**, not claim-based (contract TODO for Merkle-claim).
- [ ] **Tie-break rule** for equal scores is undefined.
- [ ] **No domain separation** between leaves and internal nodes.
- [ ] Dump is **not yet pinned** (filesystem only) → availability not guaranteed.
- [ ] Root proposal is **not permissionless** yet → liveness depends on the operator.
- [ ] Vault **yield strategy, keeper automation, and sponsor buckets are not implemented**.

---

## 14. Non-goals

- Fully trustless / permissionless resolution.
- Storing the full leaderboard on-chain (infeasible; we store roots instead of data).
- Per-user on-chain state for Division 0 users (beyond the sponsored top-3 + root).
- Automatic refunds / clawbacks on dispute.
