import type { BrowserContext } from "playwright";

// LinkedIn's own persistent auth cookie. Checking for it directly is far
// more reliable than inferring login state from page content: a logged-out
// session doesn't always redirect to /login or /authwall — individual job
// postings render at their normal URL with their real title, just silently
// missing signals that only the authenticated view includes (e.g. a
// "Reposted" badge), which URL/title-based login-wall checks won't catch.
export async function isLinkedInSessionActive(context: BrowserContext): Promise<boolean> {
  const cookies = await context.cookies("https://www.linkedin.com");
  return cookies.some((cookie) => cookie.name === "li_at");
}
