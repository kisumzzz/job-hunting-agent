import type { JobMatchBucket, Profile } from "../types.js";

export interface JobMatchInput {
  title: string | null;
  location?: string | null;
  previewText?: string | null;
  description?: string | null;
}

export interface JobMatchResult {
  score: number;
  bucket: JobMatchBucket;
  reasons: string[];
}

function tokenize(text: string): Set<string> {
  return new Set(text.toLowerCase().split(/[^a-z0-9+.#]+/).filter((token) => token.length > 1));
}

// Heuristic, not LLM-scored: this runs once per LinkedIn search result
// (up to the per-run cap), and an extra model call per result would
// multiply the cost/latency of a search run for little benefit — a
// title/skill keyword overlap is enough to triage which results are worth
// a human's attention before anything gets scraped or approved.
export function scoreJobMatch(profile: Profile, input: JobMatchInput): JobMatchResult {
  const haystack = [input.title, input.previewText, input.description].filter(Boolean).join(" ").toLowerCase();

  if (!haystack.trim()) {
    return { score: 0, bucket: null, reasons: [] };
  }

  const reasons: string[] = [];
  let score = 20; // baseline for any listing we could actually read text from

  const matchedSkills = (profile.resumeData.skills ?? []).filter((skill) =>
    skill.trim() && haystack.includes(skill.toLowerCase()),
  );
  if (matchedSkills.length > 0) {
    score += Math.min(matchedSkills.length, 6) * 8;
    reasons.push(`Matches skills: ${matchedSkills.slice(0, 6).join(", ")}`);
  }

  const pastTitleWords = new Set<string>();
  for (const job of profile.resumeData.workHistory ?? []) {
    for (const word of tokenize(job.title)) pastTitleWords.add(word);
  }
  const titleWords = input.title ? tokenize(input.title) : new Set<string>();
  const overlappingTitleWords = [...titleWords].filter((word) => pastTitleWords.has(word));
  if (overlappingTitleWords.length > 0) {
    score += Math.min(overlappingTitleWords.length, 3) * 12;
    reasons.push(`Title overlaps with past role(s): ${overlappingTitleWords.join(", ")}`);
  }

  if (input.location) {
    const isRemote = /remote/i.test(input.location);
    const profileLocWords = profile.location ? tokenize(profile.location) : new Set<string>();
    const locWords = tokenize(input.location);
    if (isRemote) {
      score += 10;
      reasons.push("Remote-friendly listing");
    } else if (profile.location && [...locWords].some((word) => profileLocWords.has(word))) {
      score += 10;
      reasons.push(`Location overlaps with profile (${profile.location})`);
    }
  }

  score = Math.max(0, Math.min(100, score));

  let bucket: JobMatchBucket;
  if (score >= 55) bucket = "strong_match";
  else if (score >= 30) bucket = "consider";
  else bucket = "unlikely";

  if (reasons.length === 0) {
    reasons.push("No strong keyword overlap with profile skills or past titles — review manually.");
  }

  return { score, bucket, reasons };
}
