import { db } from "../db/index.js";

const DAILY_APPLY_CAP = Number(process.env.DAILY_APPLY_CAP ?? 15);
const DAILY_LINKEDIN_SEARCH_RUN_CAP = Number(process.env.DAILY_LINKEDIN_SEARCH_RUN_CAP ?? 3);
const LINKEDIN_SEARCH_RESULTS_PER_RUN_CAP = Number(
  process.env.LINKEDIN_SEARCH_RESULTS_PER_RUN_CAP ?? 25,
);

function isUnlimited(cap: number): boolean {
  return !Number.isFinite(cap) || cap <= 0;
}

// "Processed today" = jobs that entered form_filling today, per the plan
// (counts re-attempts of an errored job once per actual form_filling entry,
// not a separate manually-incremented counter).
export function getApplyCountToday(): number {
  const row = db
    .prepare(
      "SELECT COUNT(*) as count FROM status_history WHERE to_status = 'form_filling' AND date(created_at) = date('now')",
    )
    .get() as { count: number };
  return row.count;
}

export function canStartFormFilling(): { allowed: boolean; usedToday: number; cap: number } {
  const usedToday = getApplyCountToday();
  return {
    allowed: isUnlimited(DAILY_APPLY_CAP) ? true : usedToday < DAILY_APPLY_CAP,
    usedToday,
    cap: DAILY_APPLY_CAP,
  };
}

export function getLinkedInSearchRunCountToday(): number {
  const row = db
    .prepare(
      "SELECT COUNT(*) as count FROM search_runs WHERE date(created_at) = date('now')",
    )
    .get() as { count: number };
  return row.count;
}

export function canStartLinkedInSearchRun(): {
  allowed: boolean;
  usedToday: number;
  cap: number;
} {
  const usedToday = getLinkedInSearchRunCountToday();
  return {
    allowed: isUnlimited(DAILY_LINKEDIN_SEARCH_RUN_CAP) ? true : usedToday < DAILY_LINKEDIN_SEARCH_RUN_CAP,
    usedToday,
    cap: DAILY_LINKEDIN_SEARCH_RUN_CAP,
  };
}

export function recordLinkedInSearchRun(query: string, resultCount: number): void {
  const cappedCount = isUnlimited(LINKEDIN_SEARCH_RESULTS_PER_RUN_CAP)
    ? resultCount
    : Math.min(resultCount, LINKEDIN_SEARCH_RESULTS_PER_RUN_CAP);
  db.prepare("INSERT INTO search_runs (query, result_count) VALUES (?, ?)").run(
    query,
    cappedCount,
  );
}

export const RATE_LIMITS = {
  DAILY_APPLY_CAP,
  DAILY_LINKEDIN_SEARCH_RUN_CAP,
  LINKEDIN_SEARCH_RESULTS_PER_RUN_CAP,
};
