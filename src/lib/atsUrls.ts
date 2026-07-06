import type { AtsType } from "../types.js";

// Pulled out of browser/scrape.ts into its own leaf module: extensionCommands.ts
// needs these too, and browser/scrape.ts needs extensionCommands.ts (to route
// LinkedIn scraping through the extension) — importing straight from
// browser/scrape.ts on both sides would be a circular import.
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
