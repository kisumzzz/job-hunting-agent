import { getBrowserContext } from "./context.js";
import type { AtsType } from "../types.js";

export function detectAtsType(url: string): AtsType {
  const host = new URL(url).hostname;
  if (host.includes("ashbyhq.com")) return "ashby";
  if (host.includes("jobs.gem.com")) return "gem";
  if (host.includes("greenhouse.io")) return "greenhouse";
  if (host.includes("lever.co")) return "lever";
  if (host.includes("myworkdayjobs.com")) return "workday";
  if (host.includes("linkedin.com")) return "linkedin";
  return null;
}

export function normalizeApplicationUrl(url: string): string {
  const parsed = new URL(url);
  const atsType = detectAtsType(parsed.toString());

  if (atsType === "ashby") {
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length >= 2 && parts[2] !== "application") {
      parsed.pathname = `/${parts[0]}/${parts[1]}/application`;
    }
  }

  return parsed.toString();
}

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

// Confirmed against a real job: an unauthenticated LinkedIn session can
// still browse job SEARCH RESULTS as a guest, but opening an individual
// job's own page can redirect straight to a sign-up/login interstitial —
// which this function, before this check existed, silently accepted as
// if "Sign Up | LinkedIn" / "Join LinkedIn ... Agree & Join" were the
// job's actual title and description. Checked by URL pattern (LinkedIn's
// own login/authwall/checkpoint/signup paths) and by page title, since a
// signup interstitial doesn't always change the URL.
function looksLikeLoginWall(pageUrl: string, title: string | null): boolean {
  if (/\/(login|authwall|checkpoint|signup|uas\/login)/i.test(pageUrl)) return true;
  if (title && /^(sign up|sign in|join)\b/i.test(title.trim())) return true;
  return false;
}

export async function scrapeJobPosting(url: string): Promise<ScrapedJob> {
  const normalizedUrl = normalizeApplicationUrl(url);
  const atsType = detectAtsType(normalizedUrl);
  const context = await getBrowserContext();
  const page = await context.newPage();
  try {
    await page.goto(normalizedUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
    // Give client-rendered ATS pages (Lever/Workday in particular) a brief
    // moment to finish rendering the job description into the DOM.
    await page.waitForTimeout(1500);

    const title = (await page.title()).trim() || null;

    if (atsType === "linkedin" && looksLikeLoginWall(page.url(), title)) {
      throw new LoginWallEncounteredError(
        "LinkedIn showed a sign-up/login wall instead of the job posting — the browser session isn't logged in. Run `npm run login` to log in manually, then retry.",
      );
    }

    const bodyText = await page.evaluate(() => document.body.innerText);
    const description = bodyText.trim().slice(0, MAX_DESCRIPTION_CHARS);
    const company = guessCompanyFromUrl(normalizedUrl, atsType);

    return { title, company, description, atsType };
  } finally {
    await page.close();
  }
}
