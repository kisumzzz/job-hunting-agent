import { enqueueOpenLinkedInUrl, waitForExtensionCommandResult } from "../lib/extensionCommands.js";
import { getProfile } from "../lib/repo.js";

export interface LinkedInSearchResult {
  url: string;
  roughTitle: string | null;
  company: string | null;
  location: string | null;
  previewText: string | null;
  postedLabel: string | null; // raw text as shown on the card, e.g. "2 weeks ago"
  reposted: boolean;
}

export class LinkedInLoginRequiredError extends Error {}

// LinkedIn's own "Experience level" filter values, and the f_E codes it
// encodes them as in the search URL.
export const LINKEDIN_EXPERIENCE_LEVELS = [
  "Internship",
  "Entry level",
  "Associate",
  "Mid-Senior level",
  "Director",
  "Executive",
] as const;

const EXPERIENCE_LEVEL_CODES: Record<string, string> = {
  internship: "1",
  "entry level": "2",
  associate: "3",
  "mid-senior level": "4",
  director: "5",
  executive: "6",
};

export const LINKEDIN_POSTED_PERIODS = [
  "past-24-hours",
  "past-week",
  "past-month",
  "any-time",
] as const;

export type LinkedInPostedPeriod = (typeof LINKEDIN_POSTED_PERIODS)[number];

const POSTED_PERIOD_CODES: Record<Exclude<LinkedInPostedPeriod, "any-time">, string> = {
  "past-24-hours": "r86400",
  "past-week": "r604800",
  "past-month": "r2592000",
};

export function buildLinkedInSearchUrl(
  keywords: string,
  location: string | undefined,
  levels: readonly string[] = [],
  period: LinkedInPostedPeriod = "past-24-hours",
): string {
  const params = new URLSearchParams({ keywords });
  if (location) params.set("location", location);
  if (period !== "any-time") {
    params.set("f_TPR", POSTED_PERIOD_CODES[period]);
  }
  const levelCodes = levels
    .map((level) => EXPERIENCE_LEVEL_CODES[level.trim().toLowerCase()])
    .filter((code): code is string => Boolean(code));
  if (levelCodes.length > 0) params.set("f_E", levelCodes.join(","));
  return `https://www.linkedin.com/jobs/search/?${params.toString()}`;
}

function canonicalizeAndDedupe(
  links: Array<{
    href: string;
    text: string;
    company: string | null;
    location: string | null;
    previewText: string | null;
    postedLabel: string | null;
    reposted: boolean;
  }>,
  maxResults: number,
): LinkedInSearchResult[] {
  const seen = new Map<string, Omit<LinkedInSearchResult, "url">>();
  for (const { href, text, company, location, previewText, postedLabel, reposted } of links) {
    // LinkedIn job links are /jobs/view/{title-slug}-{numericId}, not
    // /jobs/view/{numericId} directly — the id is a trailing suffix on
    // the slug segment, e.g. ".../jobs/view/software-engineer-at-acme-4432033379".
    const pathSegment = /\/jobs\/view\/([^/?]+)/.exec(href)?.[1];
    const id = pathSegment ? /(\d+)$/.exec(pathSegment)?.[1] : undefined;
    if (!id) continue;
    const canonicalUrl = `https://www.linkedin.com/jobs/view/${id}/`;
    if (!seen.has(canonicalUrl)) {
      seen.set(canonicalUrl, {
        roughTitle: text || null,
        company,
        location,
        previewText,
        postedLabel,
        reposted,
      });
    }
  }

  return Array.from(seen.entries())
    .slice(0, maxResults)
    .map(([url, result]) => ({ url, ...result }));
}

// Every LinkedIn search runs through the Chrome Extension, in the window
// picked under Settings, instead of this app's own separate CDP browser —
// see extensionCommands.ts's enqueueOpenLinkedInUrl for why (that separate
// browser's LinkedIn session drifts out of being logged in independently of
// the user's real day-to-day browser, and degrades silently rather than
// always redirecting to a clear login wall).
//
// This still only scrapes the search RESULTS listing page for job links +
// their visible card text, capped to maxResults — it does NOT visit each
// individual job posting (that happens later, lazily, only for whichever
// specific result a human approves), keeping this down to one page load
// regardless of how many results LinkedIn shows.
export async function searchLinkedInJobs(
  keywords: string,
  location: string | undefined,
  maxResults: number,
  levels: readonly string[] = [],
  period: LinkedInPostedPeriod = "past-24-hours",
): Promise<LinkedInSearchResult[]> {
  const preferredWindowId = getProfile()?.preferredExtensionWindowId ?? null;
  if (preferredWindowId === null) {
    throw new LinkedInLoginRequiredError(
      "No Chrome Extension window is selected — go to 档案设置 (Settings) → Chrome Extension and pick a window before searching LinkedIn.",
    );
  }

  const searchUrl = buildLinkedInSearchUrl(keywords, location, levels, period);
  const command = enqueueOpenLinkedInUrl(preferredWindowId, searchUrl, "search");
  // Worst case this stacks: up to 30s for the extension's poll alarm to
  // pick up the command, plus up to 30s tolerated for LinkedIn's own page
  // load, plus up to ~35s of scroll-to-load-more rounds (see background.js's
  // extractLinkedInSearchResultsInPage) — the timeout here needs headroom
  // above that sum, not just above the poll interval alone.
  const result = await waitForExtensionCommandResult(command.id, 140_000);

  if (!result) {
    throw new LinkedInLoginRequiredError(
      "Timed out waiting for the Chrome Extension to run this search — make sure the extension is installed and its background service worker is running.",
    );
  }
  // Kept intentionally terse (just per-round counts, not full page dumps) —
  // useful if a run comes back thinner than expected without needing to
  // re-instrument every time that happens.
  console.log(`[linkedinSearch] scroll rounds: ${result.diagnostic ?? "(none)"}`);

  if (!result.ok) {
    throw new LinkedInLoginRequiredError(
      `Extension could not run this LinkedIn search: ${result.message ?? "unknown reason"}`,
    );
  }

  return canonicalizeAndDedupe(result.results ?? [], maxResults);
}
