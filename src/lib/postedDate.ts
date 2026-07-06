const RELATIVE_PATTERN = /(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago/i;

// LinkedIn only ever shows a relative label ("2 weeks ago", "yesterday"),
// never an absolute date — this resolves that label to an approximate
// calendar date (day precision) at the time it was scraped, so a job's
// "posted" date doesn't keep drifting relative to "now" every time the UI
// re-renders it. When a listing is marked reposted, the label reflects the
// repost, not the original posting, so this doubles as the repost date too.
export function resolvePostedDate(label: string | null | undefined, now: Date = new Date()): string | null {
  if (!label) return null;
  const text = label.trim().toLowerCase();

  if (/just now/.test(text)) return now.toISOString().slice(0, 10);
  if (/yesterday/.test(text)) {
    const d = new Date(now);
    d.setDate(d.getDate() - 1);
    return d.toISOString().slice(0, 10);
  }

  const match = RELATIVE_PATTERN.exec(text);
  if (!match) return null;

  const amount = Number(match[1]);
  const unit = match[2];
  const d = new Date(now);
  switch (unit) {
    case "second":
      d.setSeconds(d.getSeconds() - amount);
      break;
    case "minute":
      d.setMinutes(d.getMinutes() - amount);
      break;
    case "hour":
      d.setHours(d.getHours() - amount);
      break;
    case "day":
      d.setDate(d.getDate() - amount);
      break;
    case "week":
      d.setDate(d.getDate() - amount * 7);
      break;
    case "month":
      d.setMonth(d.getMonth() - amount);
      break;
    case "year":
      d.setFullYear(d.getFullYear() - amount);
      break;
  }
  return d.toISOString().slice(0, 10);
}
