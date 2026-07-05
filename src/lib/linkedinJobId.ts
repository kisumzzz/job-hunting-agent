export function extractLinkedInJobId(url: string | null | undefined): string | null {
  if (!url) return null;

  try {
    const parsed = new URL(url);
    if (!/linkedin\.com$/i.test(parsed.hostname) && !/linkedin\.com$/i.test(parsed.hostname.replace(/^www\./i, ""))) {
      return null;
    }

    const match = parsed.pathname.match(/\/jobs\/view\/(\d+)/i);
    return match?.[1] ?? null;
  } catch {
    const match = String(url).match(/linkedin\.com\/jobs\/view\/(\d+)/i);
    return match?.[1] ?? null;
  }
}
