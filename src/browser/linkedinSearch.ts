import type { Page } from "playwright";
import { getBrowserContext } from "./context.js";

export interface LinkedInSearchResult {
  url: string;
  roughTitle: string | null;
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

    const links: Array<{ href: string; text: string }> = await page.evaluate(() => {
      const anchors = Array.from(document.querySelectorAll("a[href*='/jobs/view/']"));
      return anchors.map((a) => ({
        href: (a as HTMLAnchorElement).href,
        text: (a.textContent || "").trim(),
      }));
    });

    const seen = new Map<string, string | null>();
    for (const { href, text } of links) {
      // LinkedIn job links are /jobs/view/{title-slug}-{numericId}, not
      // /jobs/view/{numericId} directly — the id is a trailing suffix on
      // the slug segment, e.g. ".../jobs/view/software-engineer-at-acme-4432033379".
      const pathSegment = /\/jobs\/view\/([^/?]+)/.exec(href)?.[1];
      const id = pathSegment ? /(\d+)$/.exec(pathSegment)?.[1] : undefined;
      if (!id) continue;
      const canonicalUrl = `https://www.linkedin.com/jobs/view/${id}/`;
      if (!seen.has(canonicalUrl) && text) {
        seen.set(canonicalUrl, text);
      } else if (!seen.has(canonicalUrl)) {
        seen.set(canonicalUrl, null);
      }
    }

    return Array.from(seen.entries())
      .slice(0, maxResults)
      .map(([url, roughTitle]) => ({ url, roughTitle }));
  } finally {
    await page.close();
  }
}
