import { getRedis, keys } from "@/lib/redis";
import { config } from "@/config";
import type { Epoch, EpochState } from "@/types";

/**
 * Returns the next upcoming Saturday resolution timestamp (UTC 20:00).
 * If today is Saturday and we're before 20:00 UTC, it's today.
 * Otherwise it's the following Saturday.
 */
export function nextResolutionTimestamp(from = new Date()): Date {
  const d = new Date(from);
  d.setUTCHours(config.resolution.resolutionHourUTC, 0, 0, 0);

  const dayOfWeek = d.getUTCDay(); // 0=Sun … 6=Sat
  const targetDay = config.resolution.resolutionDayOfWeek; // 6
  let daysUntil = (targetDay - dayOfWeek + 7) % 7;

  // If today is resolution day but time has already passed, go to next week
  if (daysUntil === 0 && from >= d) daysUntil = 7;

  d.setUTCDate(d.getUTCDate() + daysUntil);
  return d;
}

/**
 * Builds a deterministic epoch ID: "epoch-YYYY-WW" using ISO week number.
 */
export function buildEpochId(resolutionDate: Date): string {
  const year = resolutionDate.getUTCFullYear();
  // ISO week number (approximate — good enough for game epochs)
  const start = new Date(Date.UTC(year, 0, 1));
  const diff = resolutionDate.getTime() - start.getTime();
  const week = Math.ceil((diff / 86_400_000 + start.getUTCDay() + 1) / 7);
  return `epoch-${year}-${String(week).padStart(2, "0")}`;
}

/**
 * Season id for an epoch — the UTC year in which it resolves.
 * An epoch that spans the new year belongs to the year it resolves in,
 * e.g. an epoch resolving 2027-01-02 is part of the 2027 season.
 */
export function seasonForEpoch(epoch: Epoch): string {
  return String(new Date(epoch.resolutionAt).getUTCFullYear());
}

/**
 * Fetches or lazily creates the current epoch in Redis.
 */
export async function getCurrentEpoch(): Promise<Epoch> {
  const redis = getRedis();

  const currentId = await redis.get<string>(keys.epochCurrent());
  if (currentId) {
    const epoch = await redis.hgetall(keys.epoch(currentId));
    if (epoch) return deserialiseEpoch(epoch as Record<string, string>);
  }

  // Bootstrap a new epoch
  return createNewEpoch();
}

export async function createNewEpoch(from?: Date): Promise<Epoch> {
  const redis = getRedis();
  const now = from ?? new Date();
  const resolutionDate = nextResolutionTimestamp(now);
  const id = buildEpochId(resolutionDate);

  const lockoutMs =
    config.resolution.lockoutHoursBeforeResolution * 60 * 60 * 1000;
  const closeAt = resolutionDate.getTime() - lockoutMs;

  const epoch: Epoch = {
    id,
    state: "open",
    openAt: now.getTime(),
    closeAt,
    resolutionAt: resolutionDate.getTime(),
  };

  await redis.hset(keys.epoch(id), serialiseEpoch(epoch));
  await redis.set(keys.epochCurrent(), id);

  return epoch;
}

export async function getEpochById(id: string): Promise<Epoch | null> {
  const redis = getRedis();
  const raw = await redis.hgetall(keys.epoch(id));
  if (!raw || Object.keys(raw).length === 0) return null;
  return deserialiseEpoch(raw as Record<string, string>);
}

export async function updateEpochState(
  id: string,
  state: EpochState
): Promise<void> {
  const redis = getRedis();
  await redis.hset(keys.epoch(id), { state });
}

// ─── Serialisation helpers ────────────────────────────────────────────────────

function serialiseEpoch(e: Epoch): Record<string, string> {
  return {
    id: e.id,
    state: e.state,
    openAt: String(e.openAt),
    closeAt: String(e.closeAt),
    resolutionAt: String(e.resolutionAt),
  };
}

function deserialiseEpoch(raw: Record<string, string>): Epoch {
  return {
    id: raw.id,
    state: raw.state as EpochState,
    openAt: Number(raw.openAt),
    closeAt: Number(raw.closeAt),
    resolutionAt: Number(raw.resolutionAt),
  };
}
