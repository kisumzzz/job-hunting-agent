import { getBrowserContext } from "./context.js";

export type AtsType = "greenhouse" | "lever" | "workday" | "linkedin" | null;

export function detectAtsType(url: string): AtsType {
  const host = new URL(url).hostname;
  if (host.includes("greenhouse.io")) return "greenhouse";
  if (host.includes("lever.co")) return "lever";
  if (host.includes("myworkdayjobs.com")) return "workday";
  if (host.includes("linkedin.com")) return "linkedin";
  return null;
}

// Best-effort company name guess from well-known ATS URL shapes
// (e.g. boards.greenhouse.io/{company}/jobs/{id}, jobs.lever.co/{company}/{id}).
// This is just a starting point for the UI — the human can edit it before
// approving materials, so an occasional wrong guess isn't load-bearing.
function guessCompanyFromUrl(url: string, atsType: AtsType): string | null {
  const path = new URL(url).pathname.split("/").filter(Boolean);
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

const MAX_DESCRIPTION_CHARS = 20000;

export async function scrapeJobPosting(url: string): Promise<ScrapedJob> {
  const atsType = detectAtsType(url);
  const context = await getBrowserContext();
  const page = await context.newPage();
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
    // Give client-rendered ATS pages (Lever/Workday in particular) a brief
    // moment to finish rendering the job description into the DOM.
    await page.waitForTimeout(1500);

    const title = (await page.title()).trim() || null;
    const bodyText = await page.evaluate(() => document.body.innerText);
    const description = bodyText.trim().slice(0, MAX_DESCRIPTION_CHARS);
    const company = guessCompanyFromUrl(url, atsType);

    return { title, company, description, atsType };
  } finally {
    await page.close();
  }
}
