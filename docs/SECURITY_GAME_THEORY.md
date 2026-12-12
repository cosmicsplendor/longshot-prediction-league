# Security & Game Theory

These are **economic disincentives and friction.** They are
designed so that abusing the game costs more than it earns; they don't make abuse
impossible. All of them assume a **rational, profit-seeking** attacker.

For the trust model these mechanisms sit on top of, see `TRUST_ASSUMPTIONS.md`.

---

## Sybil resistance

- **One position per division per wallet.**
- Paid divisions require capital locked **proportional to the position's expected value**.
- Spinning up extra wallets doesn't compound unfair advantage: expected payout scales with
  capital locked, and that capital could otherwise earn ~market interest elsewhere. You can
  win *more* or *less* than market rate — but the extra wallet can't be **unfairly
  over-compensated** relative to others.
- Two positions ⇒ roughly 2× win probability, but the **second position carries wallet
  friction** (a fresh wallet, a separate deposit, separate setup).
- **Higher division ≠ more money per se.** Liquidity tends to be thin up top, so a higher
  division often has a **similar total prize pool at higher capital** — you buy **better
  odds** rather than a bigger edge.

## Brute force fails (combinatorial explosion)

- Guaranteeing top-1/2/3 by buying **every combination** requires locking a
  combinatorially enormous set of entries: hundreds of coins choose 5–10 ⇒ **millions of
  combinations**.
- The cost stacks against you: deposit per combo + **taker fee** + **lending-protocol fee**
  + **gas** to spin up millions of wallets/bots — and you can still walk away with nothing,
  because there is always a combination you didn't buy that wins.

## Market manipulation fails (liquidity scales with prize)

- A token is only **selectable** if it clears a **liquidity threshold that scales with the
  prize**.
- Example: prize ≈ $100 ⇒ liquidity threshold ≈ $50k. Moving such a market costs more than
  the payout it could divert.
- As TVL / prize grows, the required liquidity for selectable pools grows
  **proportionally**, keeping manipulation cost above the payoff.

## Equal-weight 5–10 picks (no custom allocation)

- You cannot choose **per-coin weights**. The most any single token can carry is **20%**
  (1 of 5).
- So no single coin can dominate your result — you can't reliably beat the market by moving
  one token, which reinforces the point above.

## No stablecoins, no wrapped assets

- **No stablecoins** — otherwise "rotate into USDC/USDT during a downturn" becomes a cheat
  code everyone runs.
- **No wrapped / staked duplicates of the same asset** — reduces **concentration risk**
  where one underlying could be manipulated across multiple selectable variants.

---

## Game-theoretic note

The intended equilibrium is a **negative-sum game for attackers**: every sybil, brute-force,
or manipulation path forces the attacker to pay real frictions (deposits, fees, gas, locked
capital, liquidity depth) that exceed the expected gain, while honest players risk only
opportunity cost. In short: **attacking should cost more than playing.**

Caveat — the mechanisms break if:

- the attacker is **irrational** (willing to burn money to grief), or
- a **cost assumption changes** — e.g. liquidity thresholds stop scaling with prize, fees
  are removed, or gas becomes negligible.

Disincentives hold so long as these two conditions are kept true.
