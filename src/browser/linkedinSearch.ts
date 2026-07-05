import type { Page } from "playwright";
import { getBrowserContext } from "./context.js";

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

// Deliberately lightweight: this only scrapes the search RESULTS listing
// page for job links + their visible link text, capped to maxResults. It
// does NOT visit each individual job posting — that full scrape (title,
// company, description) happens later, lazily, only for whichever specific
// result a human actually approves (see jobs.ts's approve-search-result
// route). That keeps the automated, unattended part of a LinkedIn search
// run down to exactly one page load, regardless of how many results LinkedIn
// shows — the "behavior pattern, not which AI" risk discussion this was
// scoped around cares about exactly this kind of batch page-visit volume.
export async function searchLinkedInJobs(
  keywords: string,
  location: string | undefined,
  maxResults: number,
): Promise<LinkedInSearchResult[]> {
  const context = await getBrowserContext();
  const page: Page = await context.newPage();
  try {
    const params = new URLSearchParams({ keywords });
    if (location) params.set("location", location);
    const searchUrl = `https://www.linkedin.com/jobs/search/?${params.toString()}`;

    await page.goto(searchUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForTimeout(1500);

    if (/\/(login|authwall|checkpoint)/.test(page.url())) {
      throw new LinkedInLoginRequiredError(
        "LinkedIn redirected to a login/verification page — run `npm run login` (scripts/login.ts) to log in manually first, then retry.",
      );
    }

    const links: Array<{
      href: string;
      text: string;
      company: string | null;
      location: string | null;
      previewText: string | null;
      postedLabel: string | null;
      reposted: boolean;
    }> = await page.evaluate(() => {
      const anchors = Array.from(document.querySelectorAll("a[href*='/jobs/view/']"));

      return anchors.map((a) => {
        const anchor = a as HTMLAnchorElement;
        // The search results list wraps each card in one of these
        // containers depending on LinkedIn's current markup — falling back
        // through a few known shapes rather than depending on one exact
        // class name, since those are the part of LinkedIn's DOM most
        // likely to shift over time.
        const container =
          anchor.closest("li") ??
          anchor.closest("div[data-occludable-job-id]") ??
          anchor.closest(".job-search-card") ??
          anchor.parentElement;
        const lines = (container?.textContent || "")
          .split("\n")
          .map((line) => line.replace(/\s+/g, " ").trim())
          .filter(Boolean);
        const title = (anchor.textContent || "").replace(/\s+/g, " ").trim();
        const filtered = lines.filter((line) => line !== title);

        let company: string | null = null;
        let location: string | null = null;
        let previewText: string | null = null;
        let postedLabel: string | null = null;
        let reposted = false;

        for (const line of filtered) {
          if (/\breposted\b/i.test(line)) {
            reposted = true;
          }
          if (!postedLabel && /\b(\d+\s+(second|minute|hour|day|week|month|year)s?\s+ago|just now|yesterday)\b/i.test(line)) {
            postedLabel = line;
            continue;
          }
          if (!company && line.length <= 80) {
            company = line;
            continue;
          }
          if (!location && /\b(remote|hybrid|on-site|onsite|san |new york|ca|ny|united states)\b/i.test(line)) {
            location = line;
            continue;
          }
          if (!previewText && line.length >= 30) {
            previewText = line;
          }
        }

        return {
          href: anchor.href,
          text: title,
          company,
          location,
          previewText,
          postedLabel,
          reposted,
        };
      });
    });

    const seen = new Map<
      string,
      Omit<LinkedInSearchResult, "url">
    >();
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
  } finally {
    await page.close();
  }
}
