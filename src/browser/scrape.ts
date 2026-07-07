import { getBrowserContext } from "./context.js";
import type { AtsType } from "../types.js";
import { detectAtsType, normalizeApplicationUrl } from "../lib/atsUrls.js";
import { enqueueOpenLinkedInUrl, waitForExtensionCommandResult } from "../lib/extensionCommands.js";
import { getProfile } from "../lib/repo.js";

export { detectAtsType, normalizeApplicationUrl } from "../lib/atsUrls.js";

// Best-effort company name guess from well-known ATS URL shapes
// (e.g. boards.greenhouse.io/{company}/jobs/{id}, jobs.lever.co/{company}/{id}).
// This is just a starting point for the UI — the human can edit it before
// approving materials, so an occasional wrong guess isn't load-bearing.
function guessCompanyFromUrl(url: string, atsType: AtsType): string | null {
  const path = new URL(url).pathname.split("/").filter(Boolean);
  if (atsType === "ashby" && path.length > 0) {
    return path[0];
  }
  if ((atsType === "greenhouse" || atsType === "lever") && path.length > 0) {
    return path[0];
  }
  return null;
}

export interface ScrapedJob {
  title: string | null;
  company: string | null;
  description: string;
  atsType: AtsType;
}

export class LoginWallEncounteredError extends Error {}

const MAX_DESCRIPTION_CHARS = 20000;

// Every LinkedIn job posting is opened via the Chrome Extension, in the
// window picked under Settings, instead of this app's own separate CDP
// browser — see extensionCommands.ts's enqueueOpenLinkedInUrl for why.
async function scrapeLinkedInPostingViaExtension(url: string): Promise<ScrapedJob> {
  const preferredWindowId = getProfile()?.preferredExtensionWindowId ?? null;
  if (preferredWindowId === null) {
    throw new LoginWallEncounteredError(
      "No Chrome Extension window is selected — go to 档案设置 (Settings) → Chrome Extension and pick a window before opening LinkedIn job pages.",
    );
  }

  const command = enqueueOpenLinkedInUrl(preferredWindowId, url, "posting");
  // Same margin reasoning as linkedinSearch.ts: up to 30s poll latency plus
  // up to 30s tolerated page-load time, plus scrape time.
  const result = await waitForExtensionCommandResult(command.id, 75_000);
  if (!result) {
    throw new LoginWallEncounteredError(
      "Timed out waiting for the Chrome Extension to open this LinkedIn job — make sure the extension is installed and its background service worker is running.",
    );
  }
  if (!result.ok) {
    throw new LoginWallEncounteredError(
      `Extension could not scrape this LinkedIn job: ${result.message ?? "unknown reason"}`,
    );
  }

  return {
    title: result.title ?? null,
    company: result.company ?? null,
    description: (result.description ?? "").slice(0, MAX_DESCRIPTION_CHARS),
    atsType: "linkedin",
  };
}

export async function scrapeJobPosting(url: string): Promise<ScrapedJob> {
  const normalizedUrl = normalizeApplicationUrl(url);
  const atsType = detectAtsType(normalizedUrl);

  if (atsType === "linkedin") {
    return scrapeLinkedInPostingViaExtension(normalizedUrl);
  }

  const context = await getBrowserContext();
  const page = await context.newPage();
  try {
    await page.goto(normalizedUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
    // Give client-rendered ATS pages (Lever/Workday in particular) a brief
    // moment to finish rendering the job description into the DOM.
    await page.waitForTimeout(1500);

    const title = (await page.title()).trim() || null;
    const bodyText = await page.evaluate(() => document.body.innerText);
    const description = bodyText.trim().slice(0, MAX_DESCRIPTION_CHARS);
    const company = guessCompanyFromUrl(normalizedUrl, atsType);

    return { title, company, description, atsType };
  } finally {
    await page.close();
  }
}
